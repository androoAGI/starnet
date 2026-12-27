/* sidecar/agy/acp-client.js — the PURE ACP (Agent Client Protocol) CLIENT StarNet speaks to the user's own `agy acp`.

   StarNet is already an ACP AGENT for editors (sidecar/acp/core.js). This is the other side: StarNet as the CLIENT of
   Google's unmodified Antigravity CLI, which runs every task with its OWN agent loop and its OWN tools. That shape is the
   one Antigravity's terms (§6) permit — "wrapping it with a third-party user interface (e.g., via agent client protocol),
   calling it as a tool or subagent from another harness". What they ban, and what this module therefore never does:
   reading or relaying agy's sign-in, stripping its tools, or feeding it turn by turn as a bare model for StarNet's loop
   ("a raw model proxy for an external agent loop"). Every prompt here is ONE user message to agy's own loop; StarNet never
   sends agy a tool result or a system prompt of its own, and only a new session's first message carries the conversation so
   far, in words (recap.js).

   ACP is JSON-RPC 2.0 over newline-delimited stdio, spoken BOTH ways: StarNet calls agy (initialize, session/new,
   session/prompt, session/cancel), and agy calls back (session/update notifications while it works, and
   session/request_permission when one of its tools needs approval).

     makeAcpClient({ write, onUpdate?, onPermission?, onStderr?, log? }) -> {
       feed(chunk)                      stdout bytes from the agy process (any split; lines are reassembled)
       call(method, params) -> Promise  a request; resolves its result, rejects { code, message } on a JSON-RPC error
       notify(method, params)           a notification (no answer)
       close(reason)                    rejects every pending call (the process ended); later calls reject at once
       pending() -> number
     }
     write(line)                        one JSON-RPC message, newline included (the injected stdin edge)
     onUpdate(params)                   a session/update notification's params
     onPermission(params) -> Promise<{ optionId } | null>   null (or a throw) answers 'cancelled' — FAIL-CLOSED: no
                                        handler, an error, or no choice never approves anything

   And the pure translators the runner uses:
     mapUpdate(update) -> [action]      session/update.update -> station actions (below), [] for what StarNet ignores
     permissionAnswer(choice, options)  the JSON-RPC result for a request_permission answer
     sessionFacts(result)               session/new's result -> { sessionId, models, currentModelId, modes, currentModeId, tier }

   Station actions (mapUpdate):
     { type: 'text', delta }                          agent_message_chunk
     { type: 'reasoning', on: true }                  agent_thought_chunk (a FLAG: StarNet's contract carries no thought text)
     { type: 'tool_start', callId, name, title, input, locations }   tool_call
     { type: 'tool_update', callId, status, output, isError }         tool_call_update (status completed | failed ends it)
     { type: 'plan', entries: [{ content, status }] } plan
     { type: 'mode', modeId }                         current_mode_update

   PURE: no fs, no clock, no spawn. The process edge lives in host.js; the run wiring in runner.js. */
'use strict';
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory();
  else { root.SK = root.SK || {}; root.SK.agyAcp = factory(); }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const str = v => (v == null ? '' : String(v));
  const obj = v => (v && typeof v === 'object' && !Array.isArray(v)) ? v : {};
  const pick = (o, a, b) => (o[a] !== undefined ? o[a] : o[b]);   // agy mirrors some keys in snake_case

  function makeAcpClient(opts) {
    const o = opts || {};
    if (typeof o.write !== 'function') throw new Error('makeAcpClient: write is required');
    const log = typeof o.log === 'function' ? o.log : () => {};
    let nextId = 0, buf = '', closed = null;
    const waiting = new Map();

    function send(msg) { o.write(JSON.stringify(msg) + '\n'); }

    function call(method, params) {
      if (closed) return Promise.reject(closed);
      const id = ++nextId;
      return new Promise((resolve, reject) => {
        waiting.set(id, { resolve, reject, method });
        try { send({ jsonrpc: '2.0', id, method, params: params || {} }); }
        catch (e) { waiting.delete(id); reject(e); }
      });
    }
    function notify(method, params) { if (!closed) send({ jsonrpc: '2.0', method, params: params || {} }); }

    function answer(id, result) { if (!closed) send({ jsonrpc: '2.0', id, result }); }
    function answerError(id, code, message) { if (!closed) send({ jsonrpc: '2.0', id, error: { code, message } }); }

    function onRequest(m) {
      const params = obj(m.params);
      if (m.method === 'session/request_permission') {
        const options = Array.isArray(params.options) ? params.options : [];
        let p;
        try { p = typeof o.onPermission === 'function' ? Promise.resolve(o.onPermission(params)) : Promise.resolve(null); }
        catch (e) { p = Promise.resolve(null); }
        p.then(choice => answer(m.id, permissionAnswer(choice, options)), e => { log('permission handler failed: ' + str(e && e.message)); answer(m.id, permissionAnswer(null, options)); });
        return;
      }
      // StarNet advertises no fs / terminal client capabilities, so agy has no other reason to call us
      answerError(m.id, -32601, 'StarNet does not offer ' + str(m.method));
    }

    function onMessage(m) {
      if (!m || typeof m !== 'object') return;
      if (m.method && m.id != null) return onRequest(m);
      if (m.method) {
        if (m.method === 'session/update' && typeof o.onUpdate === 'function') {
          try { o.onUpdate(obj(m.params)); } catch (e) { log('update handler failed: ' + str(e && e.message)); }
        }
        return;
      }
      if (m.id == null) return;
      const w = waiting.get(m.id);
      if (!w) return;
      waiting.delete(m.id);
      if (m.error) w.reject(Object.assign(new Error(str(m.error.message) || 'ACP error'), { code: m.error.code, data: m.error.data, method: w.method }));
      else w.resolve(m.result);
    }

    function feed(chunk) {
      buf += str(chunk);
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let m;
        try { m = JSON.parse(line); } catch (e) { log('non-JSON line from agy: ' + line.slice(0, 200)); continue; }
        onMessage(m);
      }
    }

    function close(reason) {
      if (closed) return;
      closed = Object.assign(new Error(str(reason) || 'agy stopped'), { code: 'agy_closed' });
      for (const w of waiting.values()) w.reject(closed);
      waiting.clear();
    }

    return { feed, call, notify, close, pending: () => waiting.size };
  }

  /* A request_permission answer. A choice names one of agy's OWN offered optionIds; anything else (null, an id agy did not
     offer) is 'cancelled', which agy reads as "not approved". Never invent an allow. */
  function permissionAnswer(choice, options) {
    const id = choice && typeof choice === 'object' ? str(choice.optionId) : '';
    const offered = (Array.isArray(options) ? options : []).some(x => x && str(x.optionId) === id);
    return id && offered ? { outcome: { outcome: 'selected', optionId: id } } : { outcome: { outcome: 'cancelled' } };
  }

  /* agy's offered options, sorted into the answers StarNet's approval card gives: allow once, allow for the session, deny.
     Matched by ACP `kind` (allow_once | allow_always | reject_once | reject_always); null where agy offered none of that kind. */
  function optionsByKind(options) {
    const list = Array.isArray(options) ? options : [];
    const of = k => { const x = list.find(y => y && str(y.kind) === k); return x ? str(x.optionId) : null; };
    return { once: of('allow_once'), always: of('allow_always'), deny: of('reject_once') || of('reject_always') };
  }

  function textOf(content) {
    if (content == null) return '';
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) return content.map(textOf).filter(Boolean).join('\n');
    const c = obj(content);
    if (c.type === 'text') return str(c.text);
    if (c.type === 'content') return textOf(c.content);
    if (c.type === 'diff') return 'edited ' + str(c.path);
    if (c.content !== undefined) return textOf(c.content);
    return '';
  }

  function mapUpdate(update) {
    const u = obj(update);
    const kind = str(pick(u, 'sessionUpdate', 'session_update'));
    if (kind === 'agent_message_chunk') { const t = textOf(u.content); return t ? [{ type: 'text', delta: t }] : []; }
    if (kind === 'agent_thought_chunk') return [{ type: 'reasoning', on: true }];
    if (kind === 'tool_call') {
      const callId = str(pick(u, 'toolCallId', 'tool_call_id'));
      if (!callId) return [];
      const title = str(u.title);
      const input = pick(u, 'rawInput', 'raw_input');
      const out = [{ type: 'tool_start', callId, name: toolName(u), title, input: input === undefined ? null : input,
        locations: (Array.isArray(u.locations) ? u.locations : []).map(l => str(obj(l).path)).filter(Boolean).slice(0, 8) }];
      const st = str(u.status);
      if (st === 'completed' || st === 'failed') out.push(toolUpdate(callId, u));
      return out;
    }
    if (kind === 'tool_call_update') {
      const callId = str(pick(u, 'toolCallId', 'tool_call_id'));
      return callId ? [toolUpdate(callId, u)] : [];
    }
    if (kind === 'plan') {
      const entries = (Array.isArray(u.entries) ? u.entries : []).map(e => ({ content: str(obj(e).content).slice(0, 300), status: str(obj(e).status) || 'pending' })).slice(0, 40);
      return [{ type: 'plan', entries }];
    }
    if (kind === 'current_mode_update') return [{ type: 'mode', modeId: str(pick(u, 'currentModeId', 'current_mode_id')) }];
    return [];
  }

  function toolUpdate(callId, u) {
    const status = str(u.status);
    const raw = pick(u, 'rawOutput', 'raw_output');
    const output = textOf(u.content) || (raw == null ? '' : (typeof raw === 'string' ? raw : JSON.stringify(raw)));
    return { type: 'tool_update', callId, status, output: output.slice(0, 4000), isError: status === 'failed' };
  }

  /* A tool's NAME on the station: StarNet's tool names match ^[a-zA-Z0-9_-]{1,64}$, so agy's tools show as agy_<kind>
     (agy_read, agy_edit, agy_execute…) — never a StarNet tool's name, so nothing on the floor mistakes agy's own work for a
     StarNet capability. The human title rides separately. */
  function toolName(u) {
    const k = str(u.kind).toLowerCase().replace(/[^a-z0-9_-]/g, '') || 'other';
    return ('agy_' + k).slice(0, 64);
  }

  function sessionFacts(result) {
    const r = obj(result);
    const models = obj(r.models), modes = obj(r.modes);
    const tier = obj(obj(obj(r._meta).antigravity).tier);
    return {
      sessionId: str(pick(r, 'sessionId', 'session_id')),
      models: (Array.isArray(models.availableModels) ? models.availableModels : []).map(m => ({ id: str(obj(m).modelId), name: str(obj(m).name) })).filter(m => m.id),
      currentModelId: str(models.currentModelId),
      modes: (Array.isArray(modes.availableModes) ? modes.availableModes : []).map(m => str(obj(m).id)).filter(Boolean),
      currentModeId: str(modes.currentModeId),
      tier: tier.name ? { name: str(tier.name), id: str(tier.id) } : null
    };
  }

  return { makeAcpClient, mapUpdate, permissionAnswer, optionsByKind, sessionFacts, _internals: { textOf, toolName } };
});
