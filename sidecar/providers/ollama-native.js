/* sidecar/providers/ollama-native.js — Ollama's own /api/chat wire, spoken by the openai-compatible adapter.

   WHY THIS EXISTS (2026-09-29, issue #20 reproduced on a real Ollama 0.34.4 + qwen3:8b):
   Ollama's OpenAI-compatible /v1/chat/completions runs every model at the SERVER's default context window —
   4096 tokens on any GPU under 24 GB of VRAM — and IGNORES every request-side way of asking for more
   (`options.num_ctx`, a top-level `num_ctx`; a model preloaded natively at 32k is reloaded back to 4k). It then
   TRUNCATES SILENTLY. A StarNet task request is ~21k tokens (86 tool schemas + the operator manual), so the model
   saw ~2k of it: the tail of the tool list. qwen3:8b answered "I cannot create files … the available tools only
   support scheduling routines" and the run ended 'done' with no tool call — the exact customer report.
   The native wire takes `options.num_ctx`, and `truncate: false` turns the silent cut into an exact refusal
   ("request (20969 tokens) exceeds the available context size (4096 tokens)", n_prompt_tokens/n_ctx attached).
   The same captured request on the native wire at num_ctx 32768: prompt 20969 tokens, one fs_write call.

   This module is PURE translation — no fetch, no state:
     nativeRoot(baseUrl)                  'http://127.0.0.1:11434/v1' -> 'http://127.0.0.1:11434'
     toNativeRequest(body, opts)          an OpenAI chat body (as the adapter built it) -> a native /api/chat body
     makeChunkTranslator()                native NDJSON objects -> the OpenAI stream-chunk shape the adapter parses
     estimateTokens(body) / pickNumCtx()  size the window from the request, on a sticky ladder
     exceedFrom(detail)                   read Ollama's exceed_context_size refusal
     showFacts(json)                      /api/show -> { contextLength, supportsTools, supportsReasoning } */
'use strict';
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(require('./provider.js'));
  else { root.SK = root.SK || {}; root.SK.providers = root.SK.providers || {}; root.SK.providers.ollamaNative = factory(root.SK.providers.provider); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (provider) {
  'use strict';

  // Window sizes Ollama is asked for. A LADDER, not the exact need: every distinct num_ctx forces Ollama to reload
  // the model (seconds, and the KV cache is lost), so requests settle on a few sizes and the adapter never steps
  // DOWN within a process (see pickNumCtx's `floor`).
  const CTX_LADDER = [8192, 16384, 32768, 65536, 131072];
  // Default ceiling. The KV cache grows with the window (qwen3:8b: ~0.15 MB/token -> 64k ≈ 9.4 GB on top of the
  // weights); past what the GPU holds, Ollama spills layers to the CPU and every token slows. 64k fits an 8B model
  // on a 16 GB card and still leaves a StarNet task (~21k prompt) three times its base size. SKYNET_OLLAMA_NUM_CTX
  // pins an exact window; SKYNET_OLLAMA_MAX_CTX raises or lowers this ceiling.
  const DEFAULT_MAX_CTX = 65536;
  // Characters per token for the pre-send estimate. The captured StarNet task body measured 4.7 chars/token on
  // qwen3's tokenizer (JSON schemas tokenize densely); 4 errs large. An under-estimate is still safe: truncate:false
  // makes Ollama refuse with the exact count and the adapter resizes once (see exceedFrom).
  const CHARS_PER_TOKEN = 4;

  function nativeRoot(baseUrl) {
    return String(baseUrl || '').replace(/\/+$/, '').replace(/\/v1$/i, '');
  }

  // #102: strict Ollama templates accept one SYSTEM message, at the beginning only. This is applied by the adapter before
  // sizing/sending, including its compatible-wire fallback, and it is the SAME projection every generic Chat Completions
  // route gets (provider.projectRoles 'chat', provider-conformance-suite 2026-10-27): one leading system message, the host
  // notes and the loop's mid-run host messages (steering, continuation and verify nudges, all fenced by their own tags) as
  // user-side text, alternating roles, the request ending on a user or tool turn. It used to merge those mid-run messages
  // INTO system[0], so system[0] changed on every nudge and Ollama re-read the whole prompt (no KV-cache reuse) — a local
  // model's slowest step, on every continuation. The durable transcript is never mutated.
  function leadingSystemMessages(messages) {
    return provider.projectRoles(messages, 'chat');
  }

  function textOfParts(content) {
    if (typeof content === 'string') return { text: content, images: [] };
    if (!Array.isArray(content)) return { text: content == null ? '' : String(content), images: [] };
    const texts = [];
    const images = [];
    for (const part of content) {
      if (!part) continue;
      if (typeof part === 'string') { texts.push(part); continue; }
      if (part.type === 'text' || typeof part.text === 'string') { texts.push(String(part.text || '')); continue; }
      if (part.type === 'image_url') {
        const url = String((part.image_url && (part.image_url.url || part.image_url)) || '');
        const m = /^data:[^;,]+;base64,(.*)$/i.exec(url);
        // Ollama takes raw base64 images only; a remote URL cannot be fetched by it, so the model is told one was
        // attached rather than the reference vanishing without a trace.
        if (m) images.push(m[1]); else if (url) texts.push('[image: ' + url + ']');
      }
    }
    return { text: texts.join('\n'), images };
  }

  function parseArgs(raw) {
    if (raw && typeof raw === 'object') return raw;
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return {};
    try { const v = JSON.parse(s); return (v && typeof v === 'object' && !Array.isArray(v)) ? v : { value: v }; }
    catch (_) { return { _raw: s }; }
  }

  // OpenAI chat messages -> native messages. Differences that matter: content is a plain string (images ride in
  // `images` as bare base64), assistant tool-call arguments are OBJECTS, and a tool result names its tool
  // (`tool_name`) — the native templates key results by name, not by call id.
  function toNativeMessages(messages) {
    const nameById = {};
    const out = [];
    for (const m of Array.isArray(messages) ? messages : []) {
      if (!m || !m.role) continue;
      const { text, images } = textOfParts(m.content);
      const msg = { role: m.role, content: text };
      if (images.length) msg.images = images;
      if (m.role === 'assistant' && Array.isArray(m.tool_calls) && m.tool_calls.length) {
        msg.tool_calls = m.tool_calls.map(tc => {
          const fn = (tc && tc.function) || {};
          if (tc && tc.id) nameById[tc.id] = fn.name || '';
          const call = { function: { name: String(fn.name || ''), arguments: parseArgs(fn.arguments) } };
          if (tc && tc.id) call.id = tc.id;
          return call;
        });
      }
      if (m.role === 'tool') {
        const name = m.name || nameById[m.tool_call_id] || '';
        if (name) msg.tool_name = name;
        if (m.tool_call_id) msg.tool_call_id = m.tool_call_id;
      }
      out.push(msg);
    }
    return out;
  }

  // The native body for an OpenAI body the adapter already built (model, messages, tools, max_tokens,
  // reasoning_effort). `numCtx` is the window to ask for.
  function toNativeRequest(body, opts) {
    const o = opts || {};
    const b = body || {};
    const req = { model: b.model, messages: toNativeMessages(b.messages), stream: true, truncate: false };
    if (Array.isArray(b.tools) && b.tools.length) req.tools = b.tools;
    const options = {};
    if (o.numCtx > 0) options.num_ctx = Math.floor(o.numCtx);
    if (b.max_tokens > 0) options.num_predict = Math.floor(b.max_tokens);
    if (Object.keys(options).length) req.options = options;
    // The chat wire's reasoning_effort maps onto native `think` only when the request carried one; otherwise the
    // model's own default applies, exactly as the /v1 wire behaved (effort 'none' is never put on the wire there).
    if (typeof b.reasoning_effort === 'string' && b.reasoning_effort) req.think = b.reasoning_effort !== 'none';
    // `think` from the caller applies only when the request itself chose no effort (see the adapter: the host's own
    // background calls on a thinking model).
    else if (typeof o.think === 'boolean') req.think = o.think;
    return req;
  }

  // A body that cannot be serialized (a cycle) cannot be sent either; counting it as 0 only means the first window
  // is the smallest step, and the send itself surfaces the real failure.
  function jsonChars(value) {
    try { return JSON.stringify(value || []).length; } catch (_) { return 0; }
  }
  // An image is a fixed handful of tokens to a vision model, but megabytes of base64 on the wire: counted as text it
  // would size every screenshot turn to the ceiling. Images are counted apart, at a flat allowance each.
  const IMAGE_TOKENS = 1024;
  // `charsPerToken` (optional) counts the same characters at another ratio: the pre-dispatch fit check (fitVerdict) counts at
  // the MEASURED ratio so it refuses only a request that cannot fit even when counted generously. Sizing keeps CHARS_PER_TOKEN.
  function estimateTokens(body, charsPerToken) {
    const b = body || {};
    let images = 0;
    const text = toNativeMessages(b.messages).map(m => {
      if (!m.images) return m;
      images += m.images.length;
      const copy = Object.assign({}, m); delete copy.images; return copy;
    });
    const per = Number(charsPerToken) > 0 ? Number(charsPerToken) : CHARS_PER_TOKEN;
    return Math.ceil((jsonChars(text) + jsonChars(b.tools)) / per) + images * IMAGE_TOKENS;
  }

  // Smallest ladder step holding `need`, never below `floor` (the largest window this model already ran at in this
  // process — stepping down would reload it), never above min(model max, ceiling). A pinned window wins outright.
  function pickNumCtx(need, limits) {
    const l = limits || {};
    const pinned = Math.floor(Number(l.pinned) || 0);
    if (pinned > 0) return pinned;
    const ceiling = Math.floor(Number(l.ceiling) || 0) || DEFAULT_MAX_CTX;
    const modelMax = Math.floor(Number(l.modelMax) || 0);
    const cap = modelMax > 0 ? Math.min(modelMax, ceiling) : ceiling;
    const want = Math.max(Math.floor(Number(need) || 0), Math.floor(Number(l.floor) || 0));
    const step = CTX_LADDER.find(s => s >= want) || CTX_LADDER[CTX_LADDER.length - 1];
    return Math.max(1, Math.min(step, cap));
  }

  // Ollama's refusal under truncate:false, in either shape it has been seen in (a JSON error object, or that
  // object serialized inside the top-level error string). null when the text is anything else.
  function exceedFrom(detail) {
    const s = String(detail || '');
    if (!/exceed_context_size|exceeds the available context size/i.test(s)) return null;
    const num = (re) => { const m = re.exec(s); return m ? Number(m[1]) : 0; };
    const prompt = num(/n_prompt_tokens\\?"?\s*:\s*(\d+)/) || num(/request \((\d+) tokens\)/i);
    const ctx = num(/n_ctx\\?"?\s*:\s*(\d+)/) || num(/context size \((\d+) tokens\)/i);
    return prompt > 0 ? { promptTokens: prompt, numCtx: ctx } : null;
  }

  // Native NDJSON objects -> OpenAI stream chunks. Stateful per stream: tool calls are indexed in arrival order,
  // and the final chunk reports 'tool_calls' when any call arrived (Ollama says done_reason 'stop' either way).
  function makeChunkTranslator() {
    let calls = 0;
    return function translate(j) {
      if (!j || typeof j !== 'object') return null;
      if (j.error) return { error: { message: typeof j.error === 'string' ? j.error : JSON.stringify(j.error) } };
      const m = j.message || {};
      const delta = {};
      if (typeof m.content === 'string' && m.content) delta.content = m.content;
      if (typeof m.thinking === 'string' && m.thinking) delta.reasoning = m.thinking;
      if (Array.isArray(m.tool_calls) && m.tool_calls.length) {
        delta.tool_calls = m.tool_calls.map(tc => {
          const fn = (tc && tc.function) || {};
          const idx = calls++;
          const args = fn.arguments;
          return {
            index: idx,
            id: (tc && tc.id) || ('call_' + idx),
            type: 'function',
            function: { name: String(fn.name || ''), arguments: typeof args === 'string' ? args : JSON.stringify(args || {}) }
          };
        });
      }
      const chunk = { choices: [{ index: 0, delta, finish_reason: null }] };
      if (j.done) {
        const reason = String(j.done_reason || 'stop');
        chunk.choices[0].finish_reason = reason === 'length' ? 'length' : (calls > 0 ? 'tool_calls' : 'stop');
        const p = Number(j.prompt_eval_count || 0), c = Number(j.eval_count || 0);
        chunk.usage = { prompt_tokens: p, completion_tokens: c, total_tokens: p + c };
      }
      return chunk;
    };
  }

  // /api/show -> the facts the catalog needs. Ollama states them outright, so nothing here is inferred: the
  // context window from model_info['<arch>.context_length'], tools/thinking from `capabilities`. A response
  // without a capabilities list (older servers) leaves tool support unknown (null), never false.
  function showFacts(j) {
    const facts = { contextLength: 0, supportsTools: null, supportsReasoning: null };
    if (!j || typeof j !== 'object') return facts;
    const info = j.model_info || {};
    for (const k of Object.keys(info)) {
      if (/\.context_length$/.test(k) && Number(info[k]) > 0) { facts.contextLength = Number(info[k]); break; }
    }
    if (Array.isArray(j.capabilities)) {
      facts.supportsTools = j.capabilities.indexOf('tools') >= 0;
      if (j.capabilities.indexOf('thinking') >= 0) facts.supportsReasoning = true;
    }
    // SMALL-MODEL FIT (0.15.5 fix plan 2.9). Two more facts Ollama states outright, each set only when present (a server
    // that states neither gives exactly the facts above): the weight count, and a window the user set on the model itself.
    const params = parameterCountOf(j);
    if (params > 0) facts.parameterCount = params;
    const configured = configuredCtxOf(j.parameters);
    if (configured > 0) facts.configuredCtx = configured;
    return facts;
  }
  // model_info['general.parameter_count'] (an exact count), else details.parameter_size ("4.0B", "270M", "1.5T"); 0 = unstated.
  function parameterCountOf(j) {
    const exact = Number(j.model_info && j.model_info['general.parameter_count']);
    if (exact > 0 && isFinite(exact)) return exact;
    const m = /^\s*([\d.]+)\s*([KMBT])\s*$/i.exec(String((j.details && j.details.parameter_size) || ''));
    if (!m) return 0;
    const n = Math.round(Number(m[1]) * { K: 1e3, M: 1e6, B: 1e9, T: 1e12 }[m[2].toUpperCase()]);
    return n > 0 && isFinite(n) ? n : 0;
  }
  // /api/show `parameters` is the model's Modelfile PARAMETER lines, one per line ("num_ctx    8192"): a window the user
  // (or the model's publisher) set on the model. 0 = none set.
  function configuredCtxOf(parameters) {
    const m = /^\s*num_ctx\s+(\d+)\s*$/m.exec(String(parameters || ''));
    const n = m ? Math.floor(Number(m[1])) : 0;
    return n > 0 ? n : 0;
  }

  /* SMALL LOCAL MODELS GET A LEAN REQUEST (0.15.5 fix plan 2.9; reported on Windows, Qwen 3.5 4B, 8 GB VRAM: ~31K tokens for
     a one-word request, the ladder asked num_ctx 65536 and the model spilled to the CPU). The gate is a FACT, never a model
     name: Ollama's /api/show says the model has fewer than LEAN_MAX_PARAMS weights, or this process has seen /api/ps list it
     spilling off the GPU. A model whose size is unstated and that never spilled is not lean: its request is the one it was. */
  const LEAN_MAX_PARAMS = 9e9;   // "about 8B": qwen3:8b states 8.2B, llama3.1:8b 8.0B; gemma2:9b (9.2B) is not lean
  // The measured ratio (the captured StarNet task body, qwen3's tokenizer): the fit check counts at it, so a request is
  // refused only when it cannot fit even counted generously. Sizing keeps CHARS_PER_TOKEN.
  const MEASURED_CHARS_PER_TOKEN = 4.7;
  // what the fit check leaves for the reply: a window the prompt fills to its last token answers nothing
  const MIN_REPLY_TOKENS = 1024;
  /* fitOf(facts, ctx) -> what a run on this model is sized by. Pure.
       facts  /api/show facts (showFacts) or null
       ctx    { spilled (this process saw /api/ps list the model off the GPU), hostCtx (OLLAMA_CONTEXT_LENGTH where it is
                knowable), pinned (SKYNET_OLLAMA_NUM_CTX), ceiling (StarNet's own: SKYNET_OLLAMA_MAX_CTX or 64K) }
     -> { lean, why: 'small' | 'spill' | '', parameterCount, userCtx, userSource: 'modelfile' | 'host' | '', window }
     userCtx is the window the USER set (the model's own num_ctx, else the server's OLLAMA_CONTEXT_LENGTH): it is a
     ceiling StarNet never asks past. `window` is the most this run can be given: the pin, else min(model max, StarNet's
     ceiling, the user's window). */
  function fitOf(facts, ctx) {
    const f = facts || {}, c = ctx || {};
    const params = Number(f.parameterCount) > 0 ? Number(f.parameterCount) : 0;
    const why = (params > 0 && params < LEAN_MAX_PARAMS) ? 'small' : (c.spilled === true ? 'spill' : '');
    const configured = Math.floor(Number(f.configuredCtx) || 0);
    const host = Math.floor(Number(c.hostCtx) || 0);
    const userCtx = configured > 0 ? configured : (host > 0 ? host : 0);
    const userSource = configured > 0 ? 'modelfile' : (host > 0 ? 'host' : '');
    const pinned = Math.floor(Number(c.pinned) || 0);
    const ceiling = effectiveCeiling(Math.floor(Number(c.ceiling) || 0) || DEFAULT_MAX_CTX, userCtx);
    const modelMax = Math.floor(Number(f.contextLength) || 0);
    const window = pinned > 0 ? pinned : (modelMax > 0 ? Math.min(modelMax, ceiling) : ceiling);
    return { lean: !!why, why, parameterCount: params, userCtx, userSource, window };
  }
  // StarNet's ceiling under the user's own window: never asks past what the user set (a larger user window does not raise it)
  function effectiveCeiling(ceiling, userCtx) {
    const c = Math.floor(Number(ceiling) || 0) || DEFAULT_MAX_CTX;
    const u = Math.floor(Number(userCtx) || 0);
    return u > 0 ? Math.min(c, u) : c;
  }
  /* fitVerdict(body, window) -> null when the request can be sent, else { promptTokens, window }: the prompt, counted at the
     measured ratio, leaves under MIN_REPLY_TOKENS of the window. Pure. */
  function fitVerdict(body, window) {
    const w = Math.floor(Number(window) || 0);
    if (!(w > 0)) return null;
    const promptTokens = estimateTokens(body, MEASURED_CHARS_PER_TOKEN);
    return promptTokens + MIN_REPLY_TOKENS > w ? { promptTokens, window: w } : null;
  }
  /* The refusal a request that cannot fit gets BEFORE it is sent, instead of a slow CPU spill or Ollama's own refusal deep in
     a run: the window and where it came from, the request size, and the two fixes. */
  function fitRefusal(model, verdict, fit) {
    const id = String(model || 'this model');
    const f = fit || {};
    const k = n => '~' + Math.round(n / 1000) + 'K';
    const source = f.userSource === 'modelfile' ? ' (the num_ctx set on the model itself in Ollama)'
      : f.userSource === 'host' ? ' (the OLLAMA_CONTEXT_LENGTH set for Ollama on this computer)' : '';
    return id + '\'s context window is ' + verdict.window + ' tokens' + source + ', and this request is about ' + k(verdict.promptTokens)
      + ' tokens before any reply' + (f.lean ? ', even with StarNet\'s lean request for small local models' : '') + ', so it was not sent. '
      + 'Two ways to fix it: raise the model\'s context (in Ollama: /set parameter num_ctx 16384 then /save, a Modelfile PARAMETER num_ctx line, '
      + 'or OLLAMA_CONTEXT_LENGTH), or pick a bigger GPU or a model with a larger window from the model picker in COMMS.';
  }

  /* STATUS WHEN A LOCAL MODEL SENT NO RESPONSE. Ollama can withhold headers until its first token.
     /api/ps provides placement evidence, not the cause of the silence or the current inference stage.
     A missing row does not establish that a load is underway; a loaded row does not prove prompt reading.
     Pure: psJson is the /api/ps body (or null when it could not be read). `place` says where the server is
     ('on this computer' for loopback, else 'at <host>'): a GPU box on the LAN is not this computer. */
  function psRow(psJson, model) {
    const id = String(model || '');
    return psJson && Array.isArray(psJson.models) ? psJson.models.find(m => m && (m.name === id || m.model === id)) || null : null;
  }
  function placementNote(psJson, model, promptTokens, place) {
    const server = 'Ollama ' + (place || 'on this computer');
    const id = String(model || '');
    const row = psRow(psJson, model);
    const prompt = promptTokens > 0 ? ' a ~' + Math.round(promptTokens / 1000) + 'k-token prompt' : ' the prompt';
    if (!psJson) return server + ' sent nothing back, and its status (/api/ps) could not be read.';
    if (!row) return server + ' sent nothing back, and ' + id + ' was not listed as loaded when its status was checked. It may still be loading, but this status does not establish why no response arrived.';
    const size = Number(row.size) || 0, vram = Number(row.size_vram) || 0;
    const ctx = Number(row.context_length) || 0;
    const where = !vram ? 'entirely on the CPU (no part of it is on a GPU)'
      : (size && vram < size) ? 'only ' + Math.round(vram / size * 100) + '% on the GPU, the rest on the CPU'
      : 'fully on the GPU';
    return server + ' had ' + id + ' loaded ' + where + (ctx ? ' at a ' + Math.round(ctx / 1024) + 'k window' : '')
      + ' but sent no response to' + prompt + '. '
      + (!vram || (size && vram < size) ? 'A model running on the CPU reads StarNet task prompts slowly; a smaller model, or one that fits the GPU, answers sooner.' : '');
  }

  /* THE SAME EVIDENCE AS ONE SHORT LINE, while a request is still unanswered (#99). Ollama sends no headers until its
     first token, so a model load and a long prompt read are one silent pending request; the live wait line shows this
     instead of nothing. Facts only, in Ollama's own terms (its `ollama ps` PROCESSOR column reads "55%/45% CPU/GPU"):
     the prompt size StarNet sent, where the model sits, the window it holds. Never a stage: a loaded row does not prove
     the prompt is being read, a missing row does not prove a load. `server` names a remote one ('Ollama at <host>'). */
  function placementFacts(psJson, model, promptTokens, server) {
    const who = server || 'Ollama';
    const prompt = promptTokens > 0 ? '~' + Math.round(promptTokens / 1000) + 'k-token prompt · ' : '';
    if (!psJson) return prompt + who + '\'s status (/api/ps) could not be read';
    const row = psRow(psJson, model);
    if (!row) return prompt + who + ' does not list it as loaded';
    const size = Number(row.size) || 0, vram = Number(row.size_vram) || 0;
    const ctx = Number(row.context_length) || 0;
    const gpu = size ? Math.round(vram / size * 100) : 0;
    const where = !vram ? ' runs it entirely on CPU'
      : (size && vram < size) ? ' has it ' + gpu + '% on GPU, ' + (100 - gpu) + '% on CPU'
      : ' has it fully on GPU';
    return prompt + who + where + (ctx ? ' at a ' + Math.round(ctx / 1024) + 'k window' : '');
  }

  // Whether /api/ps lists this model with part (or all) of it off the GPU. false when it is not listed or unreadable:
  // no row is no evidence of a spill.
  function spillsToCpu(psJson, model) {
    const row = psRow(psJson, model);
    if (!row) return false;
    const size = Number(row.size) || 0, vram = Number(row.size_vram) || 0;
    return !vram || (size > 0 && vram < size);
  }

  // The window a model is CURRENTLY loaded at according to /api/ps, or 0 (not loaded / unreadable).
  function loadedWindow(psJson, model) {
    const row = psRow(psJson, model);
    return row ? (Math.floor(Number(row.context_length)) || 0) : 0;
  }

  return { CTX_LADDER, DEFAULT_MAX_CTX, placementNote, placementFacts, spillsToCpu, loadedWindow, psRow, nativeRoot, leadingSystemMessages, toNativeMessages, toNativeRequest, estimateTokens, pickNumCtx,
    exceedFrom, makeChunkTranslator, showFacts, LEAN_MAX_PARAMS, MEASURED_CHARS_PER_TOKEN, fitOf, effectiveCeiling, fitVerdict, fitRefusal };
});
