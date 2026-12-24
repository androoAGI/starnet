/* WHICH MODELS STARNET SUGGESTS (2026-12-23). A suggestion names a model LINE ("the newest Sol"), never a version: the
   version is read off the list the provider itself just answered with. The lists this replaces were written into the build
   and aged with every release: the OPENAI card still offered GPT-5.5 ten weeks after OpenAI retired it for ChatGPT
   sign-ins, and a user asked whether StarNet only runs GPT-5.5.
     newest(provider, list)  the suggestion chips, best first: one model per line the live list carries.
     first(provider, list)   the id an empty field is filled with: the first of those, else the name the vendor itself
                             keeps on its newest model. '' = nothing to suggest.
   Nothing live, nothing suggested: a row marked `fallback` is this build's own word, never a provider's.
     OFFLINE                 the ONE hand-written list. It is never a suggestion: it is what the picker shows, labelled
                             "catalog offline", when a CONNECTED provider's list cannot be read, and what a WAKE tries
                             then. Ids read off the vendors' own pages on 2026-12-23. */
'use strict';
const ModelPicks = (() => {
  // {v} = the version: "5-6" and "4p1" read as 5.6 and 4.1. A pattern names the plain model only: "-pro", dated and region
  // variants of a line are one search away in the list, never the suggestion.
  const V = '(\\d{1,2}(?:[.p-]\\d{1,2})?)';
  const line = (pattern, tag, more) => Object.assign({ re: new RegExp('^' + pattern.replace('{v}', V) + '$', 'i'), tag: tag || '' }, more);
  const LINES = {
    openai: [line('gpt-{v}-sol', 'balanced'), line('gpt-{v}-astra', 'deepest'), line('gpt-{v}-luna', 'cheap')],
    anthropic: [line('claude-sonnet-{v}(?:-\\d{8})?', 'balanced'), line('claude-opus-{v}(?:-\\d{8})?', 'deepest')],
    gemini: [line('gemini-(?:{v}-)?neon', 'balanced'), line('gemini-(?:{v}-)?carbon', 'deepest'), line('gemini-(?:{v}-)?helium', 'fast')],
    xai: [line('grok-{v}', '', { decimal: true })],   // xAI counts in decimals: Grok 4.20 came before 4.3
    groq: [line('openai/gpt-oss-120b', 'fast'), line('qwen/qwen{v}-27b')],
    mistral: [line('mistral-large-latest'), line('mistral-medium-latest'), line('mistral-small-latest', 'fast')],
    deepseek: [line('deepseek-flash', 'cheap'), line('deepseek-v{v}-pro', 'deepest')],
    together: [line('moonshotai/kimi-k{v}-pro'), line('deepseek-ai/deepseek-v{v}-flash', 'cheap')],
    fireworks: [line('accounts/fireworks/models/kimi-k{v}-pro'), line('accounts/fireworks/models/deepseek-v{v}-flash', 'cheap')],
    // Perplexity publishes no list to read; these two names are the ones it keeps on its newest models (steady)
    perplexity: [line('sonar-pro', 'search', { steady: true }), line('sonar', '', { steady: true })],
    cerebras: [line('gpt-oss-120b', 'fast'), line('qwen-{v}-27b')],
    openrouter: [line('anthropic/claude-opus-{v}', 'deepest'), line('anthropic/claude-sonnet-{v}', 'balanced'), line('openai/gpt-{v}-sol'), line('google/gemini-(?:{v}-)?neon')],
    // StarNet credit reads the cloud's tier list first (app.js tierPicksFrom); this row is for when that list cannot be read
    starnet: [line('anthropic/claude-sonnet-{v}'), line('anthropic/claude-opus-{v}'), line('deepseek/deepseek-v{v}-flash', 'cheap')]
  };
  LINES.codex = LINES.openai;
  LINES.grok = LINES.xai;
  // Claude Code has no list to read either: its own `sonnet` always runs the newest Sonnet (sidecar/providers/claude-cli.js)
  const STEADY = { 'claude-cli': 'sonnet' };
  const OFFLINE = Object.freeze({
    codex: ['gpt-6.2-sol', 'gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-6-luna'],
    openai: ['gpt-6-sol', 'gpt-6-luna'],   // the newest that run tools with an API key (registry.js, GPT-6 AND TOOLS)
    anthropic: ['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-haiku-5-5'],
    gemini: ['gemini-4-neon', 'gemini-4-carbon', 'gemini-helium'],
    grok: ['grok-4.7', 'grok-4.6'],
    xai: ['grok-4.7', 'grok-4.6'],
    kimi: ['k3.2-flash', 'kimi-for-coding'],
    groq: ['openai/gpt-oss-120b', 'qwen/qwen3.8-27b'],
    mistral: ['mistral-large-latest', 'mistral-medium-latest', 'mistral-small-latest'],
    deepseek: ['deepseek-flash', 'deepseek-v4-pro'],
    together: ['moonshotai/Kimi-K3.1-Pro', 'deepseek-ai/DeepSeek-V4.1-Flash'],
    fireworks: ['accounts/fireworks/models/kimi-k3p1-pro', 'accounts/fireworks/models/deepseek-v4p1-flash'],
    perplexity: ['sonar-pro', 'sonar', 'sonar-reasoning-pro'],
    cerebras: ['gpt-oss-120b', 'qwen-3.8-27b'],
    'claude-cli': ['sonnet', 'opus', 'haiku'],
    openrouter: ['anthropic/claude-sonnet-5.6', 'anthropic/claude-opus-5.6', 'openai/gpt-6.2-sol', 'google/gemini-4-neon'],
    // the managed catalog's own ids, as the cloud's tier list places them (a bare 'gpt-…' is not in that catalog, #93)
    starnet: ['anthropic/claude-sonnet-5.5', 'anthropic/claude-opus-5.5', 'deepseek/deepseek-v4.1-flash']
    // none for ollama and custom: what they serve is only what is installed there, so no name of ours can be right
  });

  const rowsOf = list => (Array.isArray(list) ? list : []).filter(m => m && m.id);
  // major and minor are whole numbers (6.10 is newer than 6.2), at most two digits each, so one number orders them
  const versionOf = (text, decimal) => { const [major, minor] = String(text).split(/[.p-]/i); return Number(major) + (minor ? Number(decimal ? '0.' + minor : minor / 100) : 0); };
  // the list's own name without its vendor prefix ("Anthropic: Claude Sonnet 5.6"); '' when the list has none (the page words the id)
  function nameOf(m) {
    const name = String(m.displayName || m.name || '');
    return (name && name !== String(m.id)) ? name.replace(/^[^:/]{1,40}:\s+/, '').trim() : '';
  }
  function newest(provider, list) {
    const out = [];
    for (const l of (LINES[provider] || [])) {
      let top = null, at = -1;
      for (const m of rowsOf(list)) {
        if (m.fallback === true && !l.steady) continue;
        if (m.supportsTools === false && !l.steady) continue;   // every task sends tools: GPT-6.1 and newer on an OpenAI API key
        const hit = l.re.exec(String(m.id)); if (!hit) continue;
        const v = hit[1] ? versionOf(hit[1], l.decimal) : 99;   // a name with no number is the one its vendor keeps on the newest (gemini-helium)
        // the same version listed twice (a plain id and its dated copy): the shorter id, the one that keeps following the line
        if (v > at || (v === at && String(m.id).length < String(top.id).length)) { top = m; at = v; }
      }
      if (top) out.push({ id: String(top.id), label: nameOf(top), tag: l.tag });
    }
    return out;
  }
  function first(provider, list) {
    const top = newest(provider, list)[0];
    if (top) return top.id;
    const steady = STEADY[provider];
    return steady && rowsOf(list).some(m => m.id === steady) ? steady : '';
  }
  return { newest, first, OFFLINE };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = ModelPicks;
