/* An optional local shortcut while writing in COMMS. It owns neither Send nor the
   draft. The only network operation is reading the exact run on a deliberate click. */
(function (root, factory) {
  if (typeof module !== 'undefined' && module.exports) module.exports = factory(
    require('./turnkinds'), require('./turnmerge'), require('./repeatwork'));
  else root.RepeatIntent = factory(root.TurnKinds, root.TurnMerge, root.RepeatWork);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (kinds, merge, repeat) {
  'use strict';

  // A small set of explicit references to the preceding result. Preferences,
  // timed requests, questions about capability, pasted instructions and slash commands stay in chat.
  function recognize(text) {
    if (typeof text !== 'string' || text.length > 180 || /[\r\n]/.test(text)) return null;
    const query = text.trim().toLowerCase().replace(/’/g, "'").replace(/[.?!]+$/, '').replace(/\s+/g, ' ')
      .replace(/^(?:please |i (?:want|need) you to |i'd like you to |(?:can|could|would) you (?:please )?|let's )/, '')
      .replace(/,? please$/, '');
    if (/^(?:turn|make|save|set up) (?:this|that|this result|your last reply) (?:into |as )?a (?:reusable )?workflow$/.test(query))
      return { kind: 'brief' };
    const request = /^(?:do|repeat|use|make|recreate) (?:the same thing|this same thing|this design|this style|this format|this workflow|this|that) (.+)$/.exec(query);
    if (!request) return null;
    if (/^(?:every time|each time|from now on|as a workflow)$/.test(request[1])) return { kind: 'brief' };
    const match = /^(?:for (?:each|every|all)(?: (?:of )?my)? (?:new |future )?|(?:every time|each time|whenever|when) (?:i|we) (?:get|receive|sign|onboard|land|have|take on|bring on|start) (?:a |an )?(?:new )?)(client|customer|project|order|brief|request)s?$/.exec(request[1]);
    return match ? { kind: match[1] } : null;
  }

  // Inspect the tail only. A new question, tool call, missing history, or a
  // stopped turn must never make a prior success look like the selected result.
  function sourceOf(ws) {
    if (!ws || !ws.id || ws.historyRef || ws.conversationMode === 'group' || ws.worker || ws.parentStreamId ||
        ws.automation || ws.archived || !Array.isArray(ws.history) || !kinds || !merge) return null;
    const row = ws.history[ws.history.length - 1], agentId = ws.agentId || 'agent';
    if (!row || row.role !== 'assistant' || typeof row.content !== 'string' || !row.sourceRunId ||
        (row.agentId && row.agentId !== agentId) || (row.streamId && row.streamId !== ws.id) ||
        row.tool_call_id || row.toolCallId || (row.tool_calls && row.tool_calls.length) || (row.toolCalls && row.toolCalls.length) ||
        merge.localKind(row) !== 'dialogue' || kinds.classify(row).cell !== 'assistant') return null;
    const parts = merge.splitSteer([row]), end = parts[parts.length - 1];
    if (!end || end.role !== 'assistant') return null;
    let text = end.content;
    if (typeof TaskIntent !== 'undefined' && TaskIntent.strip) text = TaskIntent.strip(text);
    if (typeof Fork !== 'undefined' && Fork.stripMarkers) text = Fork.stripMarkers(text);
    if (!text.trim()) return null;
    return { streamId: ws.id, runId: row.sourceRunId, agentId, text, title: ws.title, turnId: row.turnId,
      rowId: row.rowId, project: ws.projectRoot, count: ws.history.length };
  }

  function snapshot(text, read) {
    const intent = recognize(text);
    if (!intent) return null;
    const context = read();
    const source = context && sourceOf(context.ws);
    return source && { text, intent, source, ws: context.ws, focus: context.focus };
  }

  function matches(a, b) {
    return !!(a && b && a.ws === b.ws && a.focus === b.focus && a.text === b.text &&
      Object.keys(a.source).every(k => a.source[k] === b.source[k]));
  }

  // The composer is shared across chats. Only a fresh input event can create a suggestion.
  // Repaints, file staging and focus changes can only invalidate one.
  function controller(view, read, resolve, open) {
    let offered = null, dismissed = null;
    function clear() { if (offered) { offered = null; view.hide(); } }
    function current(token) {
      return !!token && token === offered && matches(token, snapshot(view.value(), read));
    }
    function input() {
      clear();
      const text = view.value();
      const next = snapshot(text, read);
      if (matches(next, dismissed)) return;
      dismissed = null;
      offered = next;
      if (offered) view.show(offered);
    }
    function sync() { if (offered && !current(offered)) clear(); }
    async function review() {
      const token = offered;
      if (!current(token)) { clear(); return; }
      if (token.pending) return;
      token.pending = true;
      view.busy(true);
      try {
        const row = await resolve(token.source);
        if (!current(token)) return;
        if (row && open(row, token.intent)) {
          dismissed = token;
          clear();
        } else view.error('Could not verify this reply. Choose a finished result in Deliverables.');
      } catch (_) {
        if (current(token)) view.error('Could not read the run. Try again.');
      } finally {
        if (offered === token) { token.pending = false; view.busy(false); sync(); }
      }
    }
    return { input, clear() { dismissed = null; clear(); }, sync, review, dismiss() { dismissed = offered; clear(); } };
  }

  let active;
  function bind(input, state) {
    const host = document.getElementById('repeat-offer');
    if (!host || !input || active) return;
    const title = host.querySelector('[data-repeat-title]'), detail = host.querySelector('[data-repeat-detail]');
    const review = host.querySelector('[data-repeat-review]'), close = host.querySelector('[data-repeat-dismiss]');
    const view = {
      value: () => input.value,
      show(token) {
        const name = App.agentName(token.source.agentId);
        const kind = token.intent.kind;
        const item = kind === 'brief' ? 'New brief' : kind[0].toUpperCase() + kind.slice(1) + ' brief';
        title.textContent = item + ' → ' + name + ' → Outbox';
        detail.textContent = 'Use the last reply as an example?';
        review.disabled = false;
        host.hidden = false;
      },
      hide() { host.hidden = true; },
      busy(value) { review.disabled = value; },
      error(message) { detail.textContent = message; }
    };
    active = controller(view, () => {
      const context = state();
      return context && context.ws === Workstreams.active() ? context : null;
    }, source => repeat.readChat(source, true), (row, intent) => repeat.open(row, null, intent));
    input.addEventListener('input', ev => { if (ev.isComposing) active.clear(); else active.input(); });
    review.onclick = active.review;
    close.onclick = () => { active.dismiss(); input.focus(); };
  }
  return { recognize, sourceOf, controller, bind, clear: () => active && active.clear(), sync: () => active && active.sync() };
});
