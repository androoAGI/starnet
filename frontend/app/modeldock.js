/* STARNET quick model selector. Lives in COMMS beside voice controls; transport state stays in Harness. */
'use strict';

const ModelDock = (() => {
  // The exported pure helpers use the same registry in Node and in the page.
  const providerRegistry = typeof module !== 'undefined' && module.exports && typeof require === 'function'
    ? require('./provider-registry.js') : SK.providers.registry;
  const el = id => document.getElementById(id);
  // Delegates to the one complete implementation (U.esc escapes & < > " ' — quotes included, so the id="…"
  // / title="…" attribute contexts this dock builds are injection-safe); keep the null-guard the local had.
  const esc = s => U.esc(s == null ? '' : s);
  const CODEX_MODELS = ['gpt-5.5', 'gpt-5.4', 'gpt-5.4-mini', 'gpt-5.3-codex-spark'];
  // Fallback seed only (used when the live /api/models fetch fails) — real, current model ids only.
  // A missing fallback id is honest; an invented one is a lie. claude-3-5-haiku retired 2026-02-19,
  // so it's dropped here; opus-4-8 / sonnet-5 / haiku-4-5 are the current confirmed-real set.
  const ANTHROPIC_MODELS = ['claude-opus-4-8', 'claude-sonnet-5', 'claude-haiku-4-5'];
  const GEMINI_MODELS = ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash'];
  const HOSTED_FALLBACKS = {
    xai: ['grok-4.3', 'grok-4-fast', 'grok-4'],
    groq: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'meta-llama/llama-4-scout-17b-16e-instruct'],
    mistral: ['mistral-large-latest', 'mistral-medium-latest', 'mistral-small-latest'],
    deepseek: ['deepseek-chat', 'deepseek-reasoner'],   // dropped 'deepseek-v4-pro' — unconfirmed/invented; real line is chat + reasoner (+ v3 snapshots)
    together: ['meta-llama/Llama-3.3-70B-Instruct-Turbo', 'Qwen/Qwen3-Coder-480B-A35B-Instruct-FP8', 'deepseek-ai/DeepSeek-V3'],
    fireworks: ['accounts/fireworks/models/deepseek-v3p1', 'accounts/fireworks/models/kimi-k2p5', 'accounts/fireworks/models/llama-v3p3-70b-instruct'],
    perplexity: ['sonar-pro', 'sonar', 'sonar-reasoning-pro'],
    cerebras: ['llama-4-scout-17b-16e-instruct', 'llama3.1-8b', 'qwen-3-coder-480b']
  };
  // OpenRouter fallback seed — real slugs only (shown labelled "(catalog offline)" when the live fetch fails).
  // 2026-12-10: Gemini 2.5 Pro and Grok 4 had left the catalog; their current lines take their places.
  const OPENROUTER_FALLBACK = [
    'anthropic/claude-opus-4.8',
    'anthropic/claude-sonnet-5',
    'openai/gpt-5',
    'google/gemini-4-carbon',
    'x-ai/grok-4.7'
  ];
  const EFFORTS = [
    { id: 'none', label: 'OFF', title: 'Reasoning off' },
    { id: 'minimal', label: 'MIN', title: 'Minimal reasoning' },
    { id: 'low', label: 'LOW', title: 'Low reasoning' },
    { id: 'medium', label: 'MED', title: 'Medium reasoning' },
    { id: 'high', label: 'HIGH', title: 'High reasoning' },
    { id: 'xhigh', label: 'XHIGH', title: 'Extra-high reasoning' },
    { id: 'max', label: 'MAX', title: 'Maximum reasoning' }
  ];
  // Codex fallback when a catalog omits per-model levels. Declared metadata takes precedence below.
  const CODEX_EFFORTS = ['low', 'medium', 'high', 'xhigh'];
  const OPENROUTER_REASONING_EFFORTS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
  const REASONING_EFFORT_ORDER = OPENROUTER_REASONING_EFFORTS;
  const OFF_ONLY_EFFORTS = ['none'];
  const GROUP_NAMES = {
    anthropic: 'ANTHROPIC',
    openai: 'OPENAI',
    google: 'GOOGLE',
    'x-ai': 'XAI',
    meta: 'META',
    'meta-llama': 'META',
    mistralai: 'MISTRAL',
    deepseek: 'DEEPSEEK',
    qwen: 'QWEN',
    cohere: 'COHERE'
  };
  // CLAUDE CODE sits with the other subscription sign-ins (2026-10-02): at 15.5 its handful of models sank under
  // OpenRouter's whole catalog, and only an exact "claude code" search found them.
  const PROVIDER_RANK = { starnet: -1, codex: 0, grok: 1, kimi: 2, 'claude-cli': 2.5, antigravity: 2.6, openrouter: 3, openai: 4, anthropic: 5, gemini: 6, xai: 7, groq: 8, mistral: 9, deepseek: 10, together: 11, fireworks: 12, perplexity: 13, cerebras: 14, ollama: 15, custom: 16 };
  // A linked station with an EMPTY wallet still led with STARNET, so its managed "Claude Opus" sat right above CLAUDE
  // CODE's and one mis-pick sent every run into "Out of managed credit" (2026-10-21 user reports). A REPORTED balance
  // <= 0 sinks the group below every other provider and labels it NO CREDITS; an unknown balance (null) changes nothing.
  let starnetBalanceUsd = null;
  function starnetDry() { return typeof starnetBalanceUsd === 'number' && !(starnetBalanceUsd > 0); }
  function providerRank(p) {
    if (p === 'starnet' && starnetDry()) return 19;
    return PROVIDER_RANK[p] == null ? 20 : PROVIDER_RANK[p];
  }
  async function refreshStarnetBalance() {
    let bal = null;
    if (providerEnabled('starnet')) {
      try {
        const r = await apiFetch('/api/credits?history=0', { cache: 'no-store' });
        const j = r.ok ? await r.json() : null;
        // a failed balance check answers balanceUsd:null: keep it unknown, never a $0 that buries a funded account
        if (j && j.configured && typeof j.balanceUsd === 'number' && isFinite(j.balanceUsd)) bal = j.balanceUsd;
      } catch (_) { bal = null; }
    }
    starnetBalanceUsd = bal;
  }

  let opts = {};
  let wired = false;
  let open = false;
  // #93: when the dock last opened and when the latest press began (performance clock). A programmatic opener
  // that reacts on POINTERDOWN (a COMMS chip) opens the dock before that press's own `click` is dispatched —
  // the outside-click closer must not read that trailing click as a click outside.
  let openedAt = 0, pressAt = 0;
  let loading = false;
  let cache = {};
  const catalogRequests = {}, cacheRevisions = {};
  // which providers' cached lists are this page's own hard-coded seed (the live fetch found nothing): never a provider's word
  const seeded = {};
  // Per-provider truth about the catalog fetch. A populated fallback list is useful for recovery, but it is
  // not proof that a saved model still belongs to the active provider. Only a successful provider response
  // may reconcile (or invalidate) the current provider/model pair.
  let catalogState = {};
  let models = [];
  let fetchGeneration = 0;
  const selectionRevision = () => typeof Harness !== 'undefined' && Harness.getSelectionRevision ? Harness.getSelectionRevision() : 0;
  const selectionIdentity = () => opts.identity ? opts.identity() : '';
  let advancedEffortsOpen = false;
  /* TIER BADGES (2026-09-29). The cloud's EDITORIAL tier list (GET /api/model-tiers → the linked cloud's
     /v1/tierlist) badges the rows it names: "S · agent", "A · cheap". Its ids are OpenRouter ids, so only rows
     whose id space IS OpenRouter's (the managed starnet catalog and direct OpenRouter) are matched — a direct
     vendor id is never guessed onto a board. No list (cloud down / unlinked) = no badges, never invented ones. */
  const TIER_ID_SPACE = { starnet: true, openrouter: true };
  const TIER_REFRESH_MS = 10 * 60 * 1000;
  let tierIndex = new Map();
  let tierLoadedAt = 0, tierRequest = null;
  function tierIndexFrom(payload) {
    const idx = new Map();
    const boards = (payload && payload.ok !== false && Array.isArray(payload.boards)) ? payload.boards : [];
    for (const b of boards) {
      const board = String((b && b.key) || '').trim();
      if (!board) continue;
      for (const t of (Array.isArray(b.tiers) ? b.tiers : [])) {
        const tier = String((t && t.tier) || '').trim().toUpperCase();
        if (!/^[SABC]$/.test(tier)) continue;
        for (const m of (Array.isArray(t.models) ? t.models : [])) {
          const id = String((m && m.id) || '').trim().toLowerCase();
          if (!id) continue;
          const list = idx.get(id) || [];
          if (!list.some(x => x.board === board)) list.push({ board, tier, note: String((m && m.note) || '').trim() });
          idx.set(id, list);
        }
      }
    }
    return idx;
  }
  function tiersFor(item, idx) {
    if (!item || !TIER_ID_SPACE[normalizeProvider(item.provider)]) return [];
    return (idx || tierIndex).get(String(item.id || '').trim().toLowerCase()) || [];
  }
  function loadTiers(force) {
    if (tierRequest) return tierRequest;
    if (!force && tierLoadedAt && Date.now() - tierLoadedAt < TIER_REFRESH_MS) return Promise.resolve(tierIndex);
    tierRequest = Promise.resolve()
      .then(() => apiFetch('/api/model-tiers' + (force ? '?force=1' : '')))
      .then(r => (r && r.ok && typeof r.json === 'function') ? r.json() : null)
      .then(j => {
        // a failed refresh that still carries the last real list (stale) keeps its badges; nothing real → none
        tierIndex = tierIndexFrom(j);
        tierLoadedAt = Date.now();
        return tierIndex;
      }, () => tierIndex)
      .finally(() => { tierRequest = null; });
    return tierRequest;
  }

  function provider() {
    const p = (typeof Harness !== 'undefined' && Harness.getProv) ? Harness.getProv() : 'openrouter';
    return normalizeProvider(p);
  }
  function providerLabel(p) {
    p = normalizeProvider(p);
    const map = { starnet: 'STARNET', antigravity: 'ANTIGRAVITY', codex: 'GPT / CODEX', grok: 'GROK OAUTH', kimi: 'KIMI OAUTH', openrouter: 'OPENROUTER', openai: 'OPENAI API', anthropic: 'ANTHROPIC', gemini: 'GEMINI', xai: 'XAI', groq: 'GROQ', mistral: 'MISTRAL', deepseek: 'DEEPSEEK', together: 'TOGETHER', fireworks: 'FIREWORKS', perplexity: 'PERPLEXITY', cerebras: 'CEREBRAS', ollama: 'OLLAMA', 'claude-cli': 'CLAUDE CODE', custom: 'CUSTOM' };
    return map[p] || String(p || 'openrouter').toUpperCase();
  }
  function normalizeProvider(p) {
    return providerRegistry.normalizeProviderId(p || 'openrouter', '');
  }
  function isAgentModel(item) {
    const p = item ? normalizeProvider(item.provider) : '';
    const id = String((item && item.id) || '').trim();
    if (p === 'openai' && /^(?:gpt-image-|chatgpt-image-|dall-e-)/i.test(id)) return false;
    // an OpenRouter-catalog batch-only row ('<id>:batch') cannot run a chat turn (sidecar providers/provider.js isBatchOnlyModel)
    return !((p === 'openrouter' || p === 'starnet') && /:batch$/i.test(id));
  }
  function apiFetch(url, init) {
    return (typeof Harness !== 'undefined' && Harness.apiFetch) ? Harness.apiFetch(url, init) : fetch(url, init);
  }

  function normalizeEffort(value) {
    if (typeof Harness !== 'undefined' && Harness.normalizeReasoningEffort) return Harness.normalizeReasoningEffort(value);
    const key = String(value || 'medium').trim().toLowerCase().replace(/[\s_-]+/g, '');
    const map = {
      off: 'none', none: 'none', no: 'none', disabled: 'none',
      min: 'minimal', minimal: 'minimal',
      low: 'low',
      med: 'medium', mid: 'medium', medium: 'medium',
      high: 'high',
      extra: 'xhigh', xtra: 'xhigh', extrahigh: 'xhigh', xhigh: 'xhigh',
      max: 'max'
    };
    return map[key] || 'medium';
  }

  function currentEffort() {
    return normalizeEffort((typeof Harness !== 'undefined' && Harness.getReasoningEffort) ? Harness.getReasoningEffort() : 'medium');
  }

  function effortLabel(id) {
    id = normalizeEffort(id);
    const e = EFFORTS.find(x => x.id === id);
    return e ? e.label : 'MED';
  }

  function effortDef(id) {
    id = normalizeEffort(id);
    return EFFORTS.find(x => x.id === id) || EFFORTS[3];
  }

  // plain-language gloss of what the effort tier MEANS — surfaced in the chip tooltip so a
  // beginner learns "MED" is a reasoning dial, not a mystery button.
  const EFFORT_MEANING = {
    none: 'no extra reasoning — fastest, cheapest',
    minimal: 'a touch of reasoning',
    low: 'light reasoning — quick answers',
    medium: 'balanced reasoning',
    high: 'deep reasoning — slower, more careful',
    xhigh: 'very deep reasoning',
    max: 'maximum reasoning — slowest, most thorough'
  };
  /* WHAT THE TOOLTIP ADDS TO A LEVEL'S GLOSS (cost audit W3.13, 2026-11-14): two facts, each only where it is true.
     - USAGE. xhigh and max use noticeably more of the Commander's usage, and nothing in the dock said so. Said in words
       only: the station keeps no per-level figures to show, and another harness's multipliers are not ours to quote
       (truthful telemetry). Not said on a route whose runs are never given the dial (the registry's
       effortDialReachesRuns: the Claude CLI), where the level changes no usage.
     - THE DEFAULT. "the default" was part of medium's gloss, so on Codex (whose default is low) the tooltip called the
       wrong level the default. It marks the level this PROVIDER runs at when nothing was chosen: the registry's
       defaultReasoningEffort (low on Codex, none on Kimi and Ollama, medium elsewhere), the same value
       Harness.getReasoningEffort falls back to.
     A hint inside the existing tooltip: no new element, no confirm step, nothing gated. */
  const EFFORT_USES_MORE = { xhigh: true, max: true };
  const EFFORT_USAGE_NOTE = 'uses noticeably more of your usage';
  const EFFORT_DEFAULT_NOTE = 'the default';
  function effortMeaning(id, p) {
    const effort = normalizeEffort(id);
    const prov = normalizeProvider(p || provider());
    let text = EFFORT_MEANING[effort] || EFFORT_MEANING.medium;
    if (EFFORT_USES_MORE[effort] && providerRegistry.effortDialReachesRuns(prov)) text += ' — ' + EFFORT_USAGE_NOTE;
    if (effort === providerRegistry.defaultReasoningEffortForProvider(prov)) text += ' — ' + EFFORT_DEFAULT_NOTE;
    return text;
  }

  /* A model with NO reasoning dial is not a model with reasoning OFF (2026-09-27 Grok user report: "none of my
     grok models have reasoning on"). With no dial, 'none' sends nothing and the model runs its own default, which
     for most modern models means it reasons anyway. Unless the catalog says the model does not reason
     (supportsReasoning === false), the honest label for that state is AUTO, not OFF. Display only: the stored
     and transported value stays 'none'. */
  const MODEL_DEFAULT_EFFORT = { id: 'none', label: 'AUTO', title: 'Model default (no reasoning dial)' };
  function dialLess(item) {
    if (!item || item.supportsReasoning === false) return false;
    const opts = effortOptionsFor(item);
    return opts.length === 1 && opts[0] === 'none';
  }
  function effortShown(effort, item) {
    if (item && item.provider === 'antigravity') return { id: 'none', label: 'AGY', title: 'Antigravity controls reasoning through the selected model' };
    const e = normalizeEffort(effort);
    return (e === 'none' && dialLess(item)) ? MODEL_DEFAULT_EFFORT : effortDef(e);
  }

  // a compact display name for the resting chip: last path segment, spaces, capped so the
  // composer never grows. Empty model → a dim placeholder.
  function shortModelName(id) {
    const raw = String(id || '').trim();
    if (!raw) return '';
    let s = raw.indexOf('/') >= 0 ? raw.split('/').pop() : raw;
    s = s.replace(/-latest$/i, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (s.length > 16) s = s.slice(0, 15).trim() + '…';
    return s.toUpperCase();
  }

  function getModel() {
    return (typeof Harness !== 'undefined' && Harness.getModel) ? String(Harness.getModel() || '') : '';
  }

  function modelLabel(item) {
    const id = String((item && item.id) || '');
    const raw = String((item && item.name) || id.split('/').pop() || id || 'no model');
    return raw.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  }

  function selectorLabel(model, effort, item) {
    const name = model ? modelLabel({ id: model }) : 'no model selected';
    return 'Model selector: ' + name + ', ' + (item ? effortShown(effort, item) : effortDef(effort)).title;
  }

  function groupOf(item) {
    return providerLabel((item && item.provider) || provider());
  }

  function asModel(item, p) {
    if (typeof item === 'string') return { id: item, name: item, provider: normalizeProvider(p) };
    const out = { id: String((item && item.id) || ''), name: (item && (item.displayName || item.name)) || String((item && item.id) || ''), provider: normalizeProvider(p) };
    if (item && item.fallback) out.fallback = true;
    const params = (item && (item.supported_parameters || item.supportedParameters)) || null;
    const efforts = (item && (item.reasoningEfforts || item.reasoning_efforts || item.supportedReasoningEfforts || item.supported_reasoning_efforts)) || null;
    if (Array.isArray(params)) out.supported_parameters = params.slice();
    if (Array.isArray(efforts)) out.reasoningEfforts = efforts.slice();
    if (item && item.supportsReasoning != null) out.supportsReasoning = !!item.supportsReasoning;
    if (item && item.supportsTools != null) out.supportsTools = !!item.supportsTools;
    // Codex carries the backend's own reasoning semantics: which level to preselect, and per-level glosses.
    const dl = item && (item.defaultReasoningLevel || item.default_reasoning_level);
    if (dl) out.defaultReasoningLevel = normalizeEffort(dl);
    const desc = item && (item.reasoningLevelDescriptions || item.reasoning_level_descriptions);
    if (desc && typeof desc === 'object') out.reasoningLevelDescriptions = desc;
    if (item && typeof item.reasoningNote === 'string' && item.reasoningNote) out.reasoningNote = item.reasoningNote;
    return out;
  }

  function mergeCurrent(list) {
    const current = getModel();
    const p = provider();
    // Preserve a saved current model only while the active catalog is unavailable. Once a successful catalog
    // says it is absent, reconcileCurrentModel() has either mapped it to a proven provider-native id or cleared
    // it. Re-inserting it here was the stale-model bug: a bare Anthropic id appeared selectable under STARNET.
    if (current && isAgentModel({ id: current, provider: p }) && !list.some(m => m.id === current && normalizeProvider(m.provider) === p) && !(catalogState[p] && catalogState[p].confirmed)) {
      list.unshift({ id: current, name: current, provider: p, fallback: true, unverifiedCurrent: true });
    }
    return list.filter(m => m && m.id && isAgentModel(m));
  }

  // Return a catalog-confirmed equivalent for a model whose provider changed. Managed StarNet/OpenRouter ids
  // are vendor/model; Anthropic's direct API uses the bare tail. Never invent a slug: a candidate is returned
  // only when that exact id is present in the successful catalog.
  function catalogEquivalent(current, p, list) {
    const id = String(current || '').trim();
    p = normalizeProvider(p);
    const rows = Array.isArray(list) ? list : [];
    if (!id) return '';
    if (rows.some(m => m && m.id === id)) return id;
    let candidate = '';
    // a batch-only variant an older build saved ('<id>:batch', never offered now) runs as its base row when the catalog lists it
    if ((p === 'starnet' || p === 'openrouter') && /:batch$/i.test(id)) candidate = id.replace(/:batch$/i, '');
    else if ((p === 'starnet' || p === 'openrouter') && id.indexOf('/') < 0) {
      candidate = 'anthropic/' + id;
      // #93: a bare vendor id ('gpt-5.5' — the default a managed setup used to save) names its routed row
      // 'openai/gpt-5.5'. Map it only when EXACTLY ONE catalog row is <vendor>/<id>: two vendors serving the
      // same tail is ambiguous, and guessing between them would run a model the user never picked.
      if (!rows.some(m => m && m.id === candidate)) {
        const tail = '/' + id;
        const hits = rows.filter(m => m && typeof m.id === 'string' && m.id.length > tail.length && m.id.slice(-tail.length) === tail && m.id.indexOf('/') === m.id.length - tail.length);
        candidate = hits.length === 1 ? hits[0].id : '';
      }
    }
    else if (p === 'anthropic' && /^anthropic\//i.test(id)) candidate = id.slice(id.indexOf('/') + 1);
    // GitHub #98: the routed spelling 'google/gemini-2.5-flash' kept after switching to native GEMINI names the
    // catalog's 'gemini-2.5-flash' — confirmed by the live catalog below, never guessed; an OpenRouter variant suffix
    // (':free', ':thinking', …) is a routing option, not part of the native name (sidecar gemini.js routedToNative)
    else if (p === 'gemini' && /^google\//i.test(id)) candidate = id.slice(id.indexOf('/') + 1).replace(/:[a-z][a-z0-9-]*$/i, '');
    return candidate && rows.some(m => m && m.id === candidate) ? candidate : '';
  }

  function reconcileCurrentModel(p, list) {
    p = normalizeProvider(p);
    if (!(catalogState[p] && catalogState[p].confirmed)) return;
    const current = getModel();
    if (!current || (Array.isArray(list) && list.some(m => m && m.id === current))) return;
    const next = catalogEquivalent(current, p, list);
    const picked = next && list.find(m => m && m.id === next);
    const effort = picked ? clampEffortForModel(choiceNow() || currentEffort(), picked) : currentEffort();
    // an open agent that follows the station has no model of its own: the one that went is the Overseer's
    const open = typeof App !== 'undefined' && App.currentAgent ? App.currentAgent() : null;
    if (open && open.id !== 'agent' && !open.model && App.setStationProvider) return settleStation(p, current, next);
    if (typeof Harness !== 'undefined' && Harness.setProv) Harness.setProv(p);
    if (typeof Harness !== 'undefined' && Harness.setModel) Harness.setModel(next);
    if (picked && typeof Harness !== 'undefined' && Harness.setReasoningEffort) Harness.setReasoningEffort(effort);
    if (opts.apply) opts.apply({
      model: next,
      provider: p,
      effort: effort,
      reason: next ? 'catalog_reconcile' : 'catalog_unavailable',
      previousModel: current
    });
  }

  // The station's model `was` is not in p's confirmed list: it becomes `next` ('' = none), on the Overseer, and is said once.
  function settleStation(p, was, next) {
    App.setStationProvider(p, next);
    if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(next
      ? 'MODEL UPDATED: ' + was + ' → ' + next + ' (confirmed in ' + providerLabel(p) + ')'
      : 'MODEL UNAVAILABLE: ' + was + ' is not in the ' + providerLabel(p) + ' catalog — pick a model to continue', next ? 'good' : 'warn');
    if (typeof Chat !== 'undefined' && Chat.refreshIdBar) Chat.refreshIdBar();
    if (typeof StationUI !== 'undefined' && StationUI.invalidate) StationUI.invalidate('settings');
  }

  /* Provider `p` was picked for the STATION (SETTINGS › AI & MODELS, the banner's free local model). The model is the Overseer's,
     so it is settled here whichever chat is open: the same model under p's own name for it, or none when p's confirmed list does
     not have it. A list that could not be confirmed changes nothing. Then every list is read as after any switch. */
  async function stationPicked(p) {
    p = normalizeProvider(p);
    const list = await fetchProviderModels(p, false);
    const hero = (typeof App !== 'undefined' && App.agents ? App.agents() : []).find(a => a.id === 'agent');
    const was = hero && normalizeProvider(hero.provider) === p ? String(hero.model || '') : '';
    if (was && catalogState[p] && catalogState[p].confirmed && !list.some(m => m && m.id === was)) settleStation(p, was, catalogEquivalent(was, p, list));
    return fetchModels(false);
  }

  function providerEnabled(p) {
    p = normalizeProvider(p || provider());
    return typeof Harness !== 'undefined' && !!(Harness.configured && Harness.configured(p));
  }

  async function codexEnabled() {
    if (typeof Harness !== 'undefined' && Harness.refreshProviderReadiness) await Harness.refreshProviderReadiness();
    return providerEnabled('codex');
  }
  // the generalized enablement probe for the other keyless device-code providers (grok/kimi): enabled iff it's
  // the active provider OR /api/auth/<pid>/status reports connected:true. Mirrors codexEnabled exactly.
  async function oauthProviderEnabled(pid) {
    if (typeof Harness !== 'undefined' && Harness.refreshProviderReadiness) await Harness.refreshProviderReadiness();
    return providerEnabled(pid);
  }

  function openRouterGroupName(item) {
    const id = String((item && item.id) || '');
    const head = id.indexOf('/') >= 0 ? id.split('/')[0].toLowerCase() : 'custom';
    return GROUP_NAMES[head] || head.toUpperCase();
  }

  function modelFamily(item) {
    const p = normalizeProvider((item && item.provider) || provider());
    const id = String((item && item.id) || '').toLowerCase();
    const name = String((item && item.name) || '').toLowerCase();
    if (p === 'codex') return 'gpt';
    if (p === 'grok' || p === 'xai') return 'grok';
    if (p === 'kimi') return 'kimi';
    if (p === 'mistral') return 'mistral';
    if (p === 'deepseek') return 'deepseek';
    if (p === 'perplexity') return 'perplexity';
    if (/^(openai|openai-internal)\//.test(id) || /\bgpt[-\s]?\d|\bgpt\b|codex/.test(id + ' ' + name)) return 'gpt';
    if (/^anthropic\//.test(id) || /claude/.test(id + ' ' + name)) return 'anthropic';
    if (/^google\//.test(id) || /gemini/.test(id + ' ' + name)) return 'google';
    if (/grok/.test(id + ' ' + name)) return 'grok';
    if (/mistral|mixtral|ministral/.test(id + ' ' + name)) return 'mistral';
    if (/deepseek/.test(id + ' ' + name)) return 'deepseek';
    if (/sonar|perplexity/.test(id + ' ' + name)) return 'perplexity';
    return 'other';
  }

  function declaredEfforts(item) {
    const raw = item && (item.reasoningEfforts || item.reasoning_efforts || item.supportedReasoningEfforts || item.supported_reasoning_efforts);
    if (!Array.isArray(raw)) return [];
    const seen = new Set(), out = [];
    for (const v of raw) {
      const e = normalizeEffort(v);
      if (!seen.has(e)) { seen.add(e); out.push(e); }
    }
    return out.length ? out : [];
  }

  function supportsReasoning(item) {
    if (normalizeProvider((item && item.provider) || provider()) === 'codex') return true;
    if (item && item.supportsReasoning != null) return !!item.supportsReasoning;
    const params = item && (item.supported_parameters || item.supportedParameters);
    if (Array.isArray(params)) {
      const set = new Set(params.map(x => String(x).toLowerCase()));
      return set.has('reasoning') || set.has('reasoning_effort') || set.has('include_reasoning');
    }
    const fam = modelFamily(item);
    return fam === 'gpt' || fam === 'anthropic' || fam === 'google' || fam === 'grok' || fam === 'deepseek';
  }

  function effortOptionsFor(item) {
    if (item && item.provider === 'antigravity') return OFF_ONLY_EFFORTS.slice();
    const declared = declaredEfforts(item);
    if (declared.length) return declared;
    if (normalizeProvider((item && item.provider) || provider()) === 'codex') return CODEX_EFFORTS.slice();
    if (!supportsReasoning(item)) return OFF_ONLY_EFFORTS.slice();
    return OPENROUTER_REASONING_EFFORTS.slice();
  }

  // Presentation only: transport and per-agent pickers keep their exact effort values.
  function reasoningPresetsFor(item) {
    const supported = effortOptionsFor(item);
    const levels = REASONING_EFFORT_ORDER.filter(e => e !== 'none' && supported.includes(e));
    if (!levels.length) return [];
    const last = levels.length - 1;
    let indices, names;
    if (levels.length < 4) {
      indices = levels.map((_, i) => i);
      names = levels.length === 1 ? ['max'] : levels.length === 2 ? ['low', 'max'] : ['low', 'medium', 'max'];
    } else {
      const preferred = ['low', 'medium', 'high'].map(e => levels.indexOf(e)).concat(last);
      indices = preferred.every((v, i) => v >= 0 && (!i || v > preferred[i - 1]))
        ? preferred : [0, Math.floor(last / 3), Math.floor(2 * last / 3), last];
      names = ['low', 'medium', 'high', 'max'];
    }
    return indices.map((index, i) => ({ id: names[i], label: names[i].toUpperCase(), effort: levels[index] }));
  }

  function reasoningPresetFor(value, item) {
    const effort = normalizeEffort(value);
    const presets = reasoningPresetsFor(item);
    if (effort === 'none' || !effortOptionsFor(item).includes(effort) || !presets.length) return null;
    // A saved finer level remains in its lower preset's range; it is never rounded down in storage.
    const index = REASONING_EFFORT_ORDER.indexOf(effort);
    return presets.filter(p => REASONING_EFFORT_ORDER.indexOf(p.effort) <= index).pop() || presets[0];
  }

  function effortForPreset(id, value, item) {
    const preset = reasoningPresetsFor(item).find(p => p.id === id);
    const current = reasoningPresetFor(value, item);
    // Re-selecting a highlighted range must not overwrite a saved MIN or XHIGH setting.
    if (!preset || (current && current.id === id)) return clampEffortForModel(value, item);
    return preset.effort;
  }

  function currentModelItem() {
    const id = getModel();
    const p = provider();
    return models.find(m => m.id === id && normalizeProvider(m.provider) === p) || { id, name: id, provider: p };
  }

  function clampEffortForModel(value, item) {
    const opts = effortOptionsFor(item);
    let effort = normalizeEffort(value);
    if (opts.indexOf(effort) >= 0) return effort;
    // When the current effort isn't supported by this model, prefer the model's own recommended default
    // (Codex carries default_reasoning_level) before falling back to nearest-neighbour clamping.
    const def = item && item.defaultReasoningLevel ? normalizeEffort(item.defaultReasoningLevel) : '';
    if (def && opts.indexOf(def) >= 0) return def;
    const set = new Set(opts);
    let idx = REASONING_EFFORT_ORDER.indexOf(effort);
    if (idx < 0) idx = REASONING_EFFORT_ORDER.indexOf('medium');
    for (let i = idx; i >= 0; i--) if (set.has(REASONING_EFFORT_ORDER[i])) return REASONING_EFFORT_ORDER[i];
    for (let i = idx + 1; i < REASONING_EFFORT_ORDER.length; i++) if (set.has(REASONING_EFFORT_ORDER[i])) return REASONING_EFFORT_ORDER[i];
    return opts[0] || 'none';
  }

  function effectiveEffort(item) {
    return clampEffortForModel(currentEffort(), item || currentModelItem());
  }

  /* The level is the person's choice, and only what a catalog SAID about the model may change it. Until the list is in, a
     model outside the few known families reads as "no levels", and saving that wrote OFF over the choice each time the
     station was opened: the next message went out with no thinking at all (12-22; 0.16.0 did it too). */
  const cataloged = item => models.indexOf(item) >= 0 && !item.unverifiedCurrent;
  function ensureCurrentEffort() {
    const item = currentModelItem();
    const raw = currentEffort();
    if (!cataloged(item)) return raw;
    const effort = clampEffortForModel(raw, item);
    if (effort !== raw && typeof Harness !== 'undefined' && Harness.setReasoningEffort) Harness.setReasoningEffort(effort);
    return effort;
  }

  async function fetchProviderModels(p, force) {
    p = normalizeProvider(p);
    if (typeof Harness !== 'undefined' && Harness.refreshProviderReadiness) await Harness.refreshProviderReadiness();
    const revision = selectionRevision();
    const request = catalogRequests[p] = (catalogRequests[p] || 0) + 1;
    const isCurrent = () => catalogRequests[p] === request && selectionRevision() === revision;
    const disconnected = () => {
      if (isCurrent()) { catalogState[p] = { confirmed: false, reason: 'not connected' }; cache[p] = []; cacheRevisions[p] = revision; seeded[p] = false; }
      return [];
    };
    if (!providerEnabled(p)) return disconnected();
    if (!force && cacheRevisions[p] === revision && cache[p] && cache[p].length) return cache[p].slice();
    let list = [];
    let confirmed = false;
    try {
      if (p === 'codex') {
        if (!(await codexEnabled())) return disconnected();
        const r = await apiFetch('/api/auth/codex/models', { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        if (j && j.error) throw new Error(j.error);
        if (!Array.isArray(j.models)) throw new Error((j && j.error) || 'invalid catalog response');
        list = j.models.map(m => asModel(m, p)); confirmed = !j.fallback && !list.some(m => m.fallback);
      } else if (p === 'grok' || p === 'kimi') {
        // the other keyless device-code providers: gate on the OAuth status, discover models via /api/auth/<pid>/models.
        if (!(await oauthProviderEnabled(p))) return disconnected();
        const r = await apiFetch('/api/auth/' + p + '/models', { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        if (j && j.error) throw new Error(j.error);
        if (!Array.isArray(j.models)) throw new Error((j && j.error) || 'invalid catalog response');
        list = j.models.map(m => asModel(m, p)); confirmed = !j.fallback && !list.some(m => m.fallback);
      } else if (p === 'antigravity') {
        // the user's own agy: its live list (`agy models`, sidecar/routes/agy-auth.js); readiness already said agy is signed in
        const r = await apiFetch('/api/auth/antigravity/models', { cache: 'no-store' });
        if (!r.ok) throw new Error('HTTP ' + r.status);
        const j = await r.json();
        if (!Array.isArray(j && j.models) || !j.models.length) throw new Error((j && j.error) || 'invalid catalog response');
        list = j.models.map(m => asModel(m, p)); confirmed = j.source === 'agy';
      } else if (typeof Harness !== 'undefined' && Harness.listModels) {
        if (!providerEnabled(p)) return disconnected();
        try {
          // The catalog must describe the SAME endpoint this provider's runs hit: a per-provider base URL rides every
          // run body (harness.js chat), so listing the default endpoint instead showed models — and reasoning dials —
          // for a host the runs never reach. starnet's endpoint is its link, never a page override.
          const override = (p !== 'starnet' && typeof Harness !== 'undefined' && Harness.getBaseUrl) ? Harness.getBaseUrl(p) : '';
          const q = override ? ('?baseUrl=' + encodeURIComponent(override)) : '';
          const r = await apiFetch('/api/models/' + encodeURIComponent(p) + q, { cache: 'no-store' });
          if (!r.ok) throw new Error('HTTP ' + r.status);
          const j = await r.json();
          if (j && j.error) throw new Error(j.error);
          if (!Array.isArray(j && j.models)) throw new Error('invalid catalog response');
          list = j.models.map(m => asModel(m, p)); confirmed = !j.fallback && !list.some(m => m.fallback);
        } catch (_) {}
        if (!confirmed) {
          list = (await Harness.listModels(p)).map(m => asModel(m, p));
          // A populated offline seed list is not evidence that a saved model was removed.
          if (list.length && !list.some(m => m.fallback)) confirmed = true;
        }
      }
    } catch (_) {}
    if (!providerEnabled(p)) return disconnected();
    if (!isCurrent()) return (cache[p] || []).slice();
    cacheRevisions[p] = revision;
    catalogState[p] = { confirmed: confirmed, reason: confirmed ? '' : 'catalog unavailable' };
    if (!confirmed) list.forEach(m => { m.fallback = true; });
    seeded[p] = false;
    if (!list.length && !confirmed && (p === 'codex' || p === 'openrouter' || p === 'anthropic' || p === 'gemini' || HOSTED_FALLBACKS[p])) {
      seeded[p] = true;
      // E4: the live catalog fetch found nothing (sidecar/provider unreachable) — fall back to the
      // hardcoded seed list, but MARK each item so the UI can label it "(catalog offline)". Without the
      // flag a seed list renders indistinguishably from a verified live catalog, asserting models the
      // harness never confirmed exist.
      list = (p === 'codex' ? CODEX_MODELS : p === 'anthropic' ? ANTHROPIC_MODELS : p === 'gemini' ? GEMINI_MODELS : HOSTED_FALLBACKS[p] || OPENROUTER_FALLBACK).map(m => { const item = asModel(m, p); item.fallback = true; return item; });
    }
    list = list.filter(isAgentModel);
    list.sort((a, b) => {
      if (p === 'openrouter') {
        const ga = openRouterGroupName(a), gb = openRouterGroupName(b);
        if (ga !== gb) return ga.localeCompare(gb);
      }
      return modelLabel(a).localeCompare(modelLabel(b)) || a.id.localeCompare(b.id);
    });
    cache[p] = list.slice();
    return list;
  }

  async function fetchModels(force) {
    const generation = ++fetchGeneration;
    const revision = selectionRevision(), identity = selectionIdentity();
    const selectedModel = getModel();
    loading = true;
    renderList();
    // Tier badges ride beside the catalog, never gate it: a slow/unreachable cloud leaves the list badge-less.
    loadTiers(!!force).then(() => { if (!loading && generation === fetchGeneration) renderList(); }).catch(() => {});
    // 'starnet' first: a linked station's own credits are the most direct way to run, and its catalog is
    // the whole managed lineup. providerEnabled() keeps it out of the list when no credits are configured.
    const ids = ['starnet', 'codex', 'grok', 'kimi', 'openrouter', 'openai', 'anthropic', 'gemini', 'xai', 'groq', 'mistral', 'deepseek', 'together', 'fireworks', 'perplexity', 'cerebras', 'ollama', 'claude-cli', 'antigravity', 'custom'];
    const active = provider();
    if (ids.indexOf(active) < 0) ids.unshift(active);
    const pending = ids.map(p => fetchProviderModels(p, force));
    const activeRequest = catalogRequests[active];
    const balance = refreshStarnetBalance().catch(() => {});
    const parts = await Promise.all(pending);
    await balance;
    const activeList = parts[ids.indexOf(active)] || [];
    // Cache completion must not apply to a later selection or focused agent.
    if (generation !== fetchGeneration) return models;
    if (catalogRequests[active] === activeRequest && revision === selectionRevision() && identity === selectionIdentity() && active === provider() && selectedModel === getModel()) {
      reconcileCurrentModel(active, activeList);
    }
    models = mergeCurrent(parts.reduce((a, b) => a.concat(b), []).filter(isAgentModel));
    models.sort((a, b) => {
      const pa = normalizeProvider(a.provider), pb = normalizeProvider(b.provider);
      if (pa !== pb) return providerRank(pa) - providerRank(pb);
      if (pa === 'openrouter') {
        const ga = openRouterGroupName(a), gb = openRouterGroupName(b);
        if (ga !== gb) return ga.localeCompare(gb);
      }
      return modelLabel(a).localeCompare(modelLabel(b)) || a.id.localeCompare(b.id);
    });
    loading = false;
    renderList();
    reflect();
    return models;
  }

  function renderEfforts() {
    const wrap = el('model-dock-efforts');
    if (!wrap) return;
    const focused = wrap.contains(document.activeElement) ? document.activeElement : null;
    const focusKey = focused && focused.dataset.reasoningFocus;
    const oldDetails = wrap.querySelector('.model-dock-advanced');
    if (oldDetails) advancedEffortsOpen = oldDetails.open;
    wrap.innerHTML = '';
    const item = currentModelItem();
    const selected = ensureCurrentEffort();
    const presets = reasoningPresetsFor(item);
    const selectedPreset = reasoningPresetFor(selected, item);
    const available = effortOptionsFor(item).map(effortDef);
    const description = id => (item.reasoningLevelDescriptions || {})[id] || effortDef(id).title;
    function button(label, effort, active, focus, click) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'model-dock-effort' + (active ? ' sel' : '');
      b.textContent = label;
      b.title = description(effort);
      b.setAttribute('aria-pressed', String(active));
      b.dataset.reasoningFocus = focus;
      b.addEventListener('click', click);
      return b;
    }
    if (presets.length) {
      const track = document.createElement('div');
      track.className = 'model-dock-presets';
      track.setAttribute('role', 'group');
      track.setAttribute('aria-label', 'Reasoning presets');
      for (const p of presets) {
        const active = !!selectedPreset && selectedPreset.id === p.id;
        const b = button(p.label, active ? selected : p.effort, active, 'preset-' + p.id, () => {
          // a press always lands, the lit one too: it saves the level on the focused agent (applyQuickModel), which the slot
          // alone never did. Skipping an unchanged level left a level only the slot held to be cleared at the next agent switch.
          applyEffort(effortForPreset(p.id, currentEffort(), currentModelItem()));
        });
        b.dataset.preset = p.id;
        track.appendChild(b);
      }
      wrap.appendChild(track);
    } else {
      const note = document.createElement('div');
      note.className = 'model-dock-reasoning-note';
      note.textContent = item.reasoningNote ? item.reasoningNote
        : dialLess(item) ? 'No reasoning dial for this model — it runs at its own default.'
        : 'This model has no adjustable reasoning.';
      wrap.appendChild(note);
    }
    // Off and provider-specific fine control stay available without crowding the main row.
    if (available.length > 1) {
      const details = document.createElement('details');
      details.className = 'model-dock-advanced';
      details.open = advancedEffortsOpen;
      const summary = document.createElement('summary');
      summary.dataset.reasoningFocus = 'advanced';
      summary.appendChild(document.createTextNode('ADVANCED'));
      const exact = document.createElement('span');
      exact.className = 'model-dock-exact-value';
      exact.textContent = effortDef(selected).label;
      summary.appendChild(exact);
      summary.setAttribute('aria-label', 'Advanced reasoning, ' + description(selected));
      details.appendChild(summary);
      const track = document.createElement('div');
      track.className = 'model-dock-exact';
      track.setAttribute('role', 'group');
      track.setAttribute('aria-label', 'Exact reasoning levels');
      for (const e of available) {
        const b = button(e.label, e.id, e.id === selected, 'exact-' + e.id, () => {
          applyEffort(e.id);   // the lit one too (the preset row above says why)
        });
        b.dataset.effort = e.id;
        track.appendChild(b);
      }
      details.appendChild(track);
      details.addEventListener('toggle', () => { if (details.isConnected) advancedEffortsOpen = details.open; });
      wrap.appendChild(details);
    }
    if (focusKey) {
      const next = Array.from(wrap.querySelectorAll('[data-reasoning-focus]')).find(b => b.dataset.reasoningFocus === focusKey);
      // A model/catalog update may remove a focused option; return to the stable search field.
      (next || el('model-dock-search')).focus({ preventScroll: true });
    }
  }

  function renderList() {
    const wrap = el('model-dock-list');
    if (!wrap) return;
    wrap.innerHTML = '';
    if (loading) {
      const div = document.createElement('div');
      div.className = 'model-dock-empty';
      div.innerHTML = '<span class="loading pulse">scanning catalog…</span>';
      wrap.appendChild(div);
      return;
    }
    const q = String((el('model-dock-search') && el('model-dock-search').value) || '').trim().toLowerCase();
    const current = getModel();
    const activeProvider = provider();
    const list = models.filter(m => {
      if (!q) return true;
      return (m.id + ' ' + modelLabel(m) + ' ' + groupOf(m) + ' ' + openRouterGroupName(m)).toLowerCase().indexOf(q) >= 0;
    });
    if (!list.length) {
      const div = document.createElement('div');
      div.className = 'model-dock-empty';
      div.textContent = 'NO MATCHES';
      wrap.appendChild(div);
      return;
    }
    let group = '';
    const choice = choiceNow();
    const frag = document.createDocumentFragment();
    for (const m of list) {
      const g = groupOf(m);
      if (g !== group) {
        group = g;
        const head = document.createElement('div');
        head.className = 'model-dock-group';
        // E4: label a group whose rows came from the hardcoded seed list (the live catalog fetch failed
        // for this provider) so an offline fallback never reads as a verified live catalog. Mirrors the
        // connect screen's "(catalog offline — type or pick a slug)" honesty.
        const groupFallback = list.some(x => groupOf(x) === g && x.fallback);
        head.textContent = group;
        if (normalizeProvider(m.provider) === 'starnet' && starnetDry()) {
          const dry = document.createElement('i');
          dry.className = 'model-dock-group-offline';
          dry.textContent = ' · NO CREDITS';
          head.appendChild(dry);
          head.title = 'your StarNet balance is ' + (starnetBalanceUsd < 0 ? '-$' : '$') + Math.abs(starnetBalanceUsd).toFixed(2) + ' — these models run on managed credits; pick one under your own sign-in or key, or add credits in the STORE';
        }
        if (groupFallback) {
          const off = document.createElement('i');
          off.className = 'model-dock-group-offline';
          off.textContent = ' (catalog offline)';
          head.appendChild(off);
          head.title = 'live catalog unreachable — showing a built-in fallback list; type a slug to use an unlisted model';
        }
        frag.appendChild(head);
      }
      const row = document.createElement('button');
      row.type = 'button';
      row.className = 'model-dock-row' + (m.id === current && normalizeProvider(m.provider) === activeProvider ? ' sel' : '') + (m.fallback ? ' fallback' : '');
      const tiers = tiersFor(m);
      row.title = (m.fallback ? m.id + ' — fallback (catalog offline, unverified)' : m.id)
        + tiers.map(t => ' · ' + t.tier + '-tier ' + t.board + (t.note ? ': ' + t.note : '')).join('');
      row.dataset.provider = normalizeProvider(m.provider);
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(m.id === current && normalizeProvider(m.provider) === activeProvider));
      const name = document.createElement('span');
      name.className = 'model-dock-row-name';
      name.textContent = modelLabel(m);
      const eff = document.createElement('span');
      eff.className = 'model-dock-row-effort';
      eff.textContent = effortShown(clampEffortForModel(choice || 'medium', m), m).label;   // the level a press on this row starts it on
      row.appendChild(name);
      if (tiers.length) {
        const badges = document.createElement('span');
        badges.className = 'model-dock-row-tiers';
        for (const t of tiers) {
          const b = document.createElement('span');
          b.className = 'model-dock-row-tier';
          b.dataset.tier = t.tier;
          b.dataset.board = t.board;
          b.textContent = t.tier + ' · ' + t.board;
          badges.appendChild(b);
        }
        row.appendChild(badges);
      }
      row.appendChild(eff);
      row.addEventListener('click', () => applyModel(m));
      frag.appendChild(row);
    }
    wrap.appendChild(frag);
  }

  /* THE LEVEL AN AGENT CHOSE. The model it is on may not take it: one with no levels runs at 'none', one with two at the nearest.
     That is the model's limit and not the person's choice, so the choice is kept beside the level that runs (the agent's own
     `effortChoice`, in the station save) and comes back with the next model that takes it, after a restart too. OFF is a choice like
     the others. One agent's is never handed to another. (12-23: it was held in this page only, and a restart made it MEDIUM.) */
  const hasLevels = item => effortOptionsFor(item).some(e => e !== 'none');
  const known = item => hasLevels(item) || cataloged(item);
  // The choice of an agent that runs at `now` on `item` and kept `kept`; '' = it never made one. A kept choice that does not
  // explain the level now is older than it (another version, or a hand, set the level since).
  function chosenEffort(now, kept, item) {
    if (kept && (!now || !known(item) || clampEffortForModel(kept, item) === now)) return normalizeEffort(kept);
    return now === 'none' && !hasLevels(item) ? '' : now;
  }
  const choiceNow = () => chosenEffort(currentEffort(), (opts.choice && opts.choice()) || '', currentModelItem());
  /* Agent `a` goes from the model it ran on (`was`: { model, provider }) to another: its level and its kept choice are settled on
     it. `named`: the level named with the model ('' = AUTO); left out, its choice comes along. */
  function moveEffort(a, was, id, p, named) {
    const item = (m, prov) => models.find(x => x.id === m && normalizeProvider(x.provider) === normalizeProvider(prov)) || { id: m, name: m, provider: normalizeProvider(prov) };
    const from = item(was.model, was.provider), to = item(id, p), now = a.reasoningEffort ? normalizeEffort(a.reasoningEffort) : '';
    let choice = chosenEffort(now, a.effortChoice, from), effort;
    if (named !== undefined) {
      effort = named;
      if (hasLevels(to) || (named && named !== 'none')) choice = named;   // on a model without levels OFF and AUTO were all there was to name
    } else {
      const level = choice || (now && known(from) ? 'medium' : '');
      effort = level && known(to) ? clampEffortForModel(level, to) : choice || now;
    }
    a.reasoningEffort = effort || null;
    if (choice) a.effortChoice = choice; else delete a.effortChoice;
  }

  function applyModel(item) {
    const picked = typeof item === 'string' ? { id: item, provider: provider() } : (item || {});
    const id = String(picked.id || '').trim();
    const pickedProvider = normalizeProvider(picked.provider || provider());
    if (!id) return;
    const choice = choiceNow(), effort = clampEffortForModel(choice || 'medium', picked);
    if (typeof Harness !== 'undefined' && Harness.setProv) Harness.setProv(pickedProvider);
    if (typeof Harness !== 'undefined' && Harness.setModel) Harness.setModel(id);
    if (typeof Harness !== 'undefined' && Harness.setReasoningEffort) Harness.setReasoningEffort(effort);
    if (opts.apply) opts.apply({ model: id, provider: pickedProvider, effort: effort, choice: choice, reason: 'model' });
    reflect();
    renderList();
    closeDock();
  }

  function applyEffort(id) {
    const effort = clampEffortForModel(id, currentModelItem());
    if (typeof Harness !== 'undefined' && Harness.setReasoningEffort) Harness.setReasoningEffort(effort);
    if (opts.apply) opts.apply(Object.assign({ model: getModel(), provider: provider(), effort: effort, reason: 'effort' }, hasLevels(currentModelItem()) ? { choice: effort } : {}));
    reflect();
    renderEfforts();
    renderList();
  }

  // Build the injected chrome (model short-name span in the resting chip + the CRT tooltip)
  // once, without touching index.html. Idempotent — safe to call from every reflect().
  function ensureChipChrome() {
    const toggle = el('model-dock-toggle');
    if (!toggle) return null;
    let nameEl = el('model-dock-model-name');
    if (!nameEl) {
      nameEl = document.createElement('span');
      nameEl.id = 'model-dock-model-name';
      nameEl.className = 'model-dock-model-name';
      nameEl.setAttribute('aria-hidden', 'true');
      // sit between the sigil and the effort chip so the chip reads MODEL · TIER
      const chip = el('model-dock-effort-chip');
      if (chip && chip.parentNode === toggle) toggle.insertBefore(nameEl, chip);
      else toggle.appendChild(nameEl);
    }
    let tip = el('model-dock-tip');
    if (!tip) {
      tip = document.createElement('div');
      tip.id = 'model-dock-tip';
      tip.className = 'model-dock-tip';
      tip.setAttribute('role', 'tooltip');
      tip.hidden = true;
      // pointer-events:none via CSS so it can never eat the click that opens the dock
      toggle.appendChild(tip);
    }
    return { nameEl, tip };
  }

  function updateTip(tip) {
    if (!tip) return;
    const current = getModel();
    const p = provider();
    const effort = currentEffort();
    const def = effortShown(effort, currentModelItem());
    const model = current ? modelLabel({ id: current }) : 'no model selected';
    tip.innerHTML =
      '<div class="mdt-row mdt-model">' + esc(model) + '</div>' +
      '<div class="mdt-row mdt-prov">' + esc(providerLabel(p)) + '</div>' +
      '<div class="mdt-sep"></div>' +
      '<div class="mdt-row mdt-tier"><b>' + esc(def.label) + '</b> · reasoning effort</div>' +
      '<div class="mdt-row mdt-mean">' + esc(def === MODEL_DEFAULT_EFFORT ? 'no dial — the model uses its own reasoning default' : effortMeaning(effort, p)) + '</div>' +
      '<div class="mdt-hint">click to change model &amp; effort</div>';
  }

  function reflect() {
    const current = getModel();
    const p = provider();
    const toggle = el('model-dock-toggle');
    const providerEl = el('model-dock-provider');
    const currentEl = el('model-dock-current-model');
    const chip = el('model-dock-effort-chip');
    const chrome = ensureChipChrome();
    if (providerEl) providerEl.textContent = providerLabel(p);
    if (currentEl) currentEl.textContent = current ? modelLabel({ id: current }) : 'NO MODEL';
    // SCOPE (front doors): the model pickers change different things — say which one THIS is. The dock writes the
    // FOCUSED agent's own model (applyQuickModel → agent.model, the same pin as its AGENTS › CONFIG). The Overseer's
    // pin IS the station default every unpinned agent follows (focusWire / stationDefaultWire), so focused on the
    // Overseer this picker sets the station default; focused on a specialist it pins that specialist only.
    const head = currentEl && currentEl.parentElement;
    if (head) {
      let scope = el('model-dock-scope');
      if (!scope) { scope = document.createElement('span'); scope.id = 'model-dock-scope'; scope.className = 'model-dock-scope'; head.appendChild(scope); }
      let who = '', id = '';
      try { who = String((opts.agentName && opts.agentName()) || '').trim(); id = String((opts.identity && opts.identity()) || ''); } catch (_) {}
      scope.textContent = id === 'agent'
        ? 'STATION DEFAULT'
        : 'MODEL FOR ' + (who ? who.toUpperCase() : 'THIS AGENT') + ' ONLY';
      scope.title = id === 'agent' ? 'Applies to agents without their own model.' : 'Also set in Agents › Config.';
    }
    const effort = ensureCurrentEffort();
    const item = currentModelItem();
    if (chip) chip.textContent = effortShown(effort, item).label;
    if (toggle) toggle.setAttribute('aria-label', selectorLabel(current, effort, item));
    if (chrome && chrome.nameEl) {
      const short = shortModelName(current);
      chrome.nameEl.textContent = short || 'CHOOSE MODEL';
      chrome.nameEl.classList.toggle('empty', !short);
    }
    if (chrome) updateTip(chrome.tip);
    renderEfforts();
  }

  function showTip() {
    const tip = el('model-dock-tip');
    if (!tip || open) return;   // never show the hover tip while the dock itself is open
    updateTip(tip);
    tip.hidden = false;
    tip.classList.add('show');
  }
  function hideTip() {
    const tip = el('model-dock-tip');
    if (!tip) return;
    tip.classList.remove('show');
    tip.hidden = true;
  }
  // first-run affordance: one subtle pulse so a new user notices the chip exists. Persisted
  // guard so it fires only until they've interacted (or seen it once).
  const PULSE_KEY = 'starnet.modeldock.seen';
  function clearPulse() {
    const toggle = el('model-dock-toggle');
    if (toggle) toggle.classList.remove('first-run');
    try { localStorage.setItem(PULSE_KEY, '1'); } catch (_) {}
  }
  function maybePulse() {
    let seen = false;
    try { seen = localStorage.getItem(PULSE_KEY) === '1'; } catch (_) {}
    if (seen) return;
    const toggle = el('model-dock-toggle');
    if (!toggle) return;
    toggle.classList.add('first-run');
    // auto-retire after a few cycles so it's a nudge, not a permanent distraction
    setTimeout(clearPulse, 9000);
  }

  function openDock() {
    const dock = el('model-dock'), toggle = el('model-dock-toggle'), search = el('model-dock-search');
    if (!dock || !toggle) return;
    hideTip();
    clearPulse();
    open = true;
    openedAt = clock();
    dock.hidden = false;
    toggle.classList.add('on');
    toggle.setAttribute('aria-expanded', 'true');
    reflect();
    fetchModels(false).then(() => { if (open) renderList(); });
    setTimeout(() => { try { if (search) search.focus(); } catch (_) {} }, 0);
  }

  function clock() { return (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now(); }

  function closeDock() {
    const dock = el('model-dock'), toggle = el('model-dock-toggle');
    open = false;
    if (dock) dock.hidden = true;
    if (toggle) {
      toggle.classList.remove('on');
      toggle.setAttribute('aria-expanded', 'false');
    }
  }

  function toggleDock() {
    if (open) closeDock(); else openDock();
  }

  // The model picker's account door always leads to StarNet. It does not change the
  // active provider, promise a working model, or start a subscription transaction.
  function openSubscription(event) {
    const invoke = (typeof window !== 'undefined' && window.__TAURI__ && window.__TAURI__.core)
      ? window.__TAURI__.core.invoke : null;
    if (!invoke) return; // Browser: the anchor's normal target=_blank navigation owns this.
    event.preventDefault();
    closeDock();
    Promise.resolve().then(() => invoke('open_external_url', { url: 'https://www.starnetos.com/pricing' }))
      .catch(() => {
        if (typeof StationUI !== 'undefined' && StationUI.notify) {
          StationUI.notify('Could not open your browser. Visit www.starnetos.com/pricing for your StarNet subscription.', 'warn');
        }
      });
  }

  function wire() {
    if (wired) return;
    wired = true;
    const toggle = el('model-dock-toggle');
    const search = el('model-dock-search');
    const refresh = el('model-dock-refresh');
    const subscription = el('model-dock-subscription');
    if (toggle) {
      // this handler stops propagation (the outside-click closer below must not see its own opening
      // press), which also means audio.js's delegated click cue never reaches the document — so the
      // dock sounds its own, directional like every other panel: open going out, close coming back.
      toggle.addEventListener('click', ev => {
        ev.preventDefault(); ev.stopPropagation();
        if (typeof SFX !== 'undefined') { if (open) SFX.close(); else SFX.open(); }
        toggleDock();
      });
      // rich CRT tooltip on hover + keyboard focus (a11y) — killed the moment the dock opens
      toggle.addEventListener('mouseenter', showTip);
      toggle.addEventListener('mouseleave', hideTip);
      toggle.addEventListener('focus', showTip);
      toggle.addEventListener('blur', hideTip);
    }
    if (search) search.addEventListener('input', renderList);
    if (refresh) refresh.addEventListener('click', () => fetchModels(true));
    if (subscription) subscription.addEventListener('click', openSubscription);
    document.addEventListener('click', ev => {
      const dock = el('model-dock'), button = el('model-dock-toggle');
      if (!open || !dock || !button) return;
      // A reasoning change can replace its clicked button before this event bubbles here.
      // The original path still identifies the click as inside the menu.
      const path = ev.composedPath ? ev.composedPath() : [];
      if (path.includes(dock) || path.includes(button) || dock.contains(ev.target) || button.contains(ev.target)) return;
      // #93 CHOOSE MODEL flashed open then shut: its chip opens the dock on pointerdown and removes its own row,
      // so the same press's click arrives afterwards — on the detached chip (Chromium) or on whatever now sits
      // under the pointer (WebKit). Neither is the user clicking outside: ignore a click on a node no longer in
      // the document, and the click finishing a press that began before the dock opened (bounded to 1s so a
      // keyboard activation long after a programmatic open still closes it).
      // (the detached-node pass is only for THAT press: a later outside click on a chip/toast ✕ that removes itself still closes)
      if (ev.target && ev.target.isConnected === false && pressAt <= openedAt) return;
      if (openedAt && pressAt <= openedAt && clock() - openedAt < 1000) return;
      closeDock();
    });
    document.addEventListener('pointerdown', () => { pressAt = clock(); }, true);
    // an Esc that closed the dock is marked used: an offer panel over COMMS must not ALSO read it as its NOT NOW (review 10-15)
    document.addEventListener('keydown', ev => { if (open && ev.key === 'Escape') { ev.preventDefault(); closeDock(); } });
  }

  function init(o) {
    fetchGeneration++;
    opts = Object.assign({}, opts, o || {});
    wire();
    reflect();
    maybePulse();
    fetchModels(false).catch(() => { loading = false; renderList(); });
  }

  // PURE catalog accessor for OTHER pickers (recruitment bay, per-agent dossier) — same provider fan-out,
  // fallbacks, gating, grouping and sort as the dock, but WITHOUT touching Harness transport state or the
  // dock DOM (the dock is a global singleton bound to the FOCUSED agent; a per-target picker must not move it).
  // `ensure: { id, provider }` guarantees a specific model (e.g. an agent's own pin) is present even if the
  // provider is unconfigured, so the picker can always show + preselect it. Returns [{ id, name, provider, … }].
  async function computeCatalog(force, ensure) {
    // #93: 'starnet' leads here exactly as in the dock — without it a per-agent picker offered managed credits only
    // while the FOCUSED agent already ran on them. providerEnabled() drops it (empty list) when the station is unlinked.
    // The same live Antigravity catalog serves the Overseer and crew. Model-only work is excluded in the run host.
    const ids = ['starnet', 'codex', 'grok', 'kimi', 'openrouter', 'openai', 'anthropic', 'gemini', 'xai', 'groq', 'mistral', 'deepseek', 'together', 'fireworks', 'perplexity', 'cerebras', 'ollama', 'claude-cli', 'antigravity', 'custom'];
    const active = provider();
    if (ids.indexOf(active) < 0) ids.unshift(active);
    const balance = refreshStarnetBalance().catch(() => {});
    const parts = await Promise.all(ids.map(p => fetchProviderModels(p, force).catch(() => [])));
    await balance;
    let list = parts.reduce((a, b) => a.concat(b), []).filter(m => m && m.id);
    if (ensure && ensure.id) {
      const eid = String(ensure.id).trim();
      const ep = normalizeProvider(ensure.provider);
      if (eid && !list.some(m => m.id === eid && normalizeProvider(m.provider) === ep)) list.unshift(asModel({ id: eid, name: eid }, ep));
    }
    // de-dup identical (provider,id) pairs the fan-out may surface twice (active provider appears in its own list)
    const seen = new Set();
    list = list.filter(m => { const k = normalizeProvider(m.provider) + '' + m.id; if (seen.has(k)) return false; seen.add(k); return true; });
    list.sort((a, b) => {
      const pa = normalizeProvider(a.provider), pb = normalizeProvider(b.provider);
      if (pa !== pb) return providerRank(pa) - providerRank(pb);
      if (pa === 'openrouter') { const ga = openRouterGroupName(a), gb = openRouterGroupName(b); if (ga !== gb) return ga.localeCompare(gb); }
      return modelLabel(a).localeCompare(modelLabel(b)) || a.id.localeCompare(b.id);
    });
    return list;
  }

  return {
    init,
    refresh: () => fetchModels(true),
    reconcile: () => fetchModels(false),
    stationPicked,
    reflect,
    open: openDock,   // programmatic open — the model_not_found error door lands here (the PRIMARY model picker; Settings→MODELS is only the fallback chain)
    close: closeDock,
    normalizeEffort,
    moveEffort,
    // reuse surface for per-target pickers (bay / dossier) — pure data + label/effort helpers, no side effects
    catalog: (o) => computeCatalog(!!(o && o.force), o && o.ensure),
    // A successful combined list may still include offline providers and seed rows.
    catalogConfirmed: p => {
      const k = normalizeProvider(p);
      return providerEnabled(k) && cacheRevisions[k] === selectionRevision() && catalogState[k]?.confirmed === true;
    },
    // the model ids provider `p`'s catalog last listed (its endpoint's, or the station's registry for it), synchronously from
    // the cache; null before a fetch, or when the list is this page's own offline seed (LEANER CREW DEFAULTS, W3.4: a summon's
    // tier pick is only ever a model the provider's catalog named)
    catalogIds: (p) => { const k = normalizeProvider(p); return (!seeded[k] && Array.isArray(cache[k]) && cache[k].length) ? cache[k].map(m => m.id) : null; },
    starnetDry,
    labels: { model: modelLabel, provider: providerLabel, group: groupOf, short: shortModelName, normProvider: normalizeProvider, orGroup: openRouterGroupName },
    efforts: { optionsFor: effortOptionsFor, label: effortLabel, clamp: clampEffortForModel, chosen: chosenEffort, list: () => EFFORTS.slice(), presetsFor: reasoningPresetsFor, presetFor: reasoningPresetFor, forPreset: effortForPreset },
    _internals: { tierIndexFrom, tiersFor, reasoningPresetsFor, reasoningPresetFor, effortForPreset, effortOptionsFor, clampEffortForModel, modelFamily, supportsReasoning, selectorLabel, catalogEquivalent, isAgentModel, asModel, dialLess, currentModelItem, cataloged,
      // the levels the model in use takes, or null while the list has not said
      knownEfforts: () => { const item = currentModelItem(); return cataloged(item) ? effortOptionsFor(item) : null; }, effortShown, effortMeaning }
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ModelDock;
