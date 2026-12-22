/* Local suggestions in COMMS. An explicit handoff or cadence has one
   preview. Just chat restores the ordinary composer and its unchanged draft. */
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

  // A self-contained timed message needs no earlier reply. Leave attachments,
  // groups, follow-ups and slash commands to the normal composer.
  function timedRequest(text) {
    if (typeof text !== 'string' || text.length > 2000 || /[\r\n]/.test(text) ||
        !/^\s*(?:(?:can|could|would) you |please )*(find|search|check|summarize|draft|write|prepare|send|give|tell|show|make|review|report|list|look up|research|collect|gather|monitor|track|remind)\b/i.test(text) ||
        /\b(it|this|that|these|those|above|previous|instead|except|never|do not|don't|don’t)\b/i.test(text)) return false;
    return !!repeat.requestTiming?.(text);
  }
  function snapshot(text, read) {
    const intent = recognize(text);
    const named = !intent && typeof text === 'string' && /^\s*([\w-]+)[:,]\s+(.+)$/i.exec(text);
    if (!intent && ((/(?:^|\s)@/.test(text)) || !timedRequest(named ? named[2] : text))) return null;
    const context = read();
    if (!intent) {
      const w = context?.ws;
      if (!w?.id || w.conversationMode === 'group' || w.automation || w.worker || w.parentStreamId || w.archived) return null;
      const matches = named && context.crew?.filter(a =>
        [a.name, a.id].some(v => v && v.toLowerCase() === named[1].toLowerCase()));
      if (named && matches?.length !== 1) return null;
      const agentId = named ? matches[0].id : w.agentId || 'agent';
      if (typeof RoomScope !== 'undefined' && RoomScope.activeRoomObj?.() && !RoomScope.activeRoomObj().crewIds.includes(agentId)) return null;
      return { text, ws: w, focus: context.focus, intent: { kind: 'timed' }, source: { streamId: w.id, agentId } };
    }
    const source = context && sourceOf(context.ws);
    return source && { text, intent, source, ws: context.ws, focus: context.focus };
  }

  function matches(a, b) {
    return !!(a && b && a.ws === b.ws && a.focus === b.focus && a.text === b.text &&
      Object.keys(a.source).every(k => a.source[k] === b.source[k]));
  }

  // The composer is shared across chats. Only a fresh input event can create a suggestion.
  // Repaints, file staging and focus changes can only invalidate one.
  function controller(view, read, resolve, open, schedule) {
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
      if (token.intent.kind === 'timed') {
        if (schedule?.(token.source.agentId, token.text.trim())) { dismissed = token; clear(); }
        else view.error('Finish the open draft in Work before scheduling.');
        return;
      }
      token.pending = true;
      view.busy(true);
      try {
        const row = await resolve(token.source);
        if (!current(token)) return;
        if (row && open(row, token.intent)) {
          dismissed = token;
          clear();
        } else view.error('Could not verify this reply. Choose a finished result in WORK › RESULTS › FILES & REVIEWS.');
      } catch (_) {
        if (current(token)) view.error('Could not read the run. Try again.');
      } finally {
        if (offered === token) { token.pending = false; view.busy(false); sync(); }
      }
    }
    return { input, timed: () => !!(offered?.intent.kind === 'timed' && current(offered)), clear() { dismissed = null; clear(); }, sync, review, dismiss() { dismissed = offered; clear(); } };
  }

  let active, team;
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
        const timed = kind === 'timed';
        review.textContent = timed ? 'Preview schedule' : 'Review workflow';
        const item = kind === 'brief' ? 'New brief' : kind[0].toUpperCase() + kind.slice(1) + ' brief';
        title.textContent = timed ? 'Repeat with ' + name + '?' : item + ' → ' + name + ' → Outbox';
        host.classList.toggle('scheduled-request', timed);
        close.textContent = timed ? 'Just chat' : '×';
        close.setAttribute('aria-label', timed ? 'Just chat' : 'Dismiss workflow suggestion');
        detail.textContent = timed ? 'Review the time before saving.' : 'Use the last reply as an example?';
        review.disabled = false;
        host.hidden = false;
      },
      hide() { host.hidden = true; },
      busy(value) { review.disabled = value; },
      error(message) { detail.textContent = message; }
    };
    active = controller(view, () => {
      const context = state();
      return context && context.ws === Workstreams.active() ? { ...context,
        crew: typeof WorkflowsWindow !== 'undefined' ? WorkflowsWindow.chatCrew?.() : [] } : null;
    }, source => repeat.readChat(source, true), (row, intent) => repeat.open(row, null, intent),
      (aid, text) => typeof WorkflowsWindow !== 'undefined' && WorkflowsWindow.reviewChat?.(aid, text));
    input.addEventListener('input', ev => { if (ev.isComposing) active.clear(); else active.input(); });
    if (typeof WorkflowsWindow !== 'undefined' && WorkflowsWindow.bindTeam) {
      team = WorkflowsWindow.bindTeam(document.getElementById('chat-team'), input, () => {
        const c = state(), w = c?.ws;
        if (!w || w !== Workstreams.active() || w.conversationMode === 'group' || w.automation || w.worker || w.archived || w.parentStreamId) return null;
        return { key: [w.id, c.focus], aid: w.agentId || 'agent', fresh: Array.isArray(w.history) && !w.history.length };
      }, shown => { if (shown) active.clear(); });
      // Fast Enter (before the preview debounce) and Send both review a
      // multi-step request. Launch requires a separate, deliberate action.
      const reviewTeam = ev => {
        if (ev.defaultPrevented || ev.isComposing || ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey ||
            (ev.type === 'keydown' && ev.key !== 'Enter')) return;
        const proposed = team?.review();
        if (!proposed && !active.timed()) return;
        ev.preventDefault(); ev.stopImmediatePropagation();
        if (!proposed && !ev.repeat) active.review();
      };
      input.addEventListener('keydown', reviewTeam, true);
      document.getElementById('chat-send')?.addEventListener('click', reviewTeam, true);
    }
    review.onclick = active.review;
    close.onclick = () => { active.dismiss(); input.focus(); };
  }
  return { recognize, timedRequest, sourceOf, controller, bind, clear: () => { active?.clear(); team?.clear(); }, sync: () => { active?.sync(); team?.sync(); } };
});
