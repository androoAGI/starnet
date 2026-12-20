/* Temporary COMMS view for a single workflow step. The WORK window owns the
   thread, the draft and all requests. Ordinary conversation nodes stay put. */
'use strict';
window.ImproveChat = (() => {
  let current;
  function add(parent, tag, cls, text) {
    const el = document.createElement(tag);
    el.className = cls;
    if (text != null) el.textContent = text;
    if (tag === 'button') el.type = 'button';
    return parent.appendChild(el);
  }

  // chat.js accepts attachments on the entire panel, including its margins.
  const dragEvents = ['dragenter', 'dragover', 'drop'];
  function shield(ev) {
    ev.stopImmediatePropagation();
    if (Array.from(ev.dataTransfer?.types || []).includes('Files')) ev.preventDefault();
  }

  function close() {
    if (!current) return;
    const { panel, head, body, hidden, expanded, game, trigger } = current;
    current = null;
    const restoreFocus = head.contains(document.activeElement) || body.contains(document.activeElement);
    for (const type of dragEvents) panel.removeEventListener(type, shield, true);
    head.remove();
    body.remove();
    panel.classList.remove('improve-active');
    if (hidden) panel.hidden = true;
    if (expanded) game.classList.add('comms-expanded');
    if (restoreFocus && trigger?.isConnected) trigger.focus({ preventScroll: true });
  }

  function mount(panel, view) {
    const game = document.getElementById('screen-game');
    const state = { panel, game, view, trigger: document.activeElement, hidden: panel.hidden,
      expanded: !view.panel && game?.classList.contains('comms-expanded') };
    if (state.expanded) game.classList.remove('comms-expanded');
    panel.hidden = false;
    panel.classList.add('improve-active');
    for (const type of dragEvents) panel.addEventListener(type, shield, true);

    // Use the native metal COMMS nameplate, without rebinding its session.
    const head = state.head = add(panel, 'h3', 'improve-head', view.panel ? 'COACH' : 'COMMS');
    add(head, 'span', 'comms-session', view.agent).dataset.tip = view.agent;
    const back = add(head, 'button', 'improve-back', 'CLOSE');
    back.setAttribute('aria-label', 'Close coaching and return to COMMS');
    const body = state.body = add(panel, 'section', 'improve-chat');
    const label = 'Coaching · ' + view.workflow + ' (Step ' + view.step + ')';
    body.setAttribute('aria-label', label);
    const tag = add(body, 'div', 'ic-label', 'Coaching · ');
    add(tag, 'span', 'ic-workflow', view.workflow).dataset.tip = view.workflow;
    add(tag, 'span', 'ic-step', ' (Step ' + view.step + ')');
    const scroll = state.scroll = add(body, 'div', 'ic-scroll scrolly');
    const context = add(scroll, 'details', 'ic-context');
    context.open = !view.panel && !view.messages?.length;
    add(context, 'summary', 'ic-summary', 'Step context');
    const fields = add(context, 'dl', 'ic-fields');
    function field(name, value) {
      add(fields, 'dt', 'ic-field', name);
      add(fields, 'dd', 'ic-value', value || 'None recorded');
    }
    field('Current instruction', view.instruction);
    field('Received', view.received);
    field('Produced', view.produced);
    field('Files', view.files?.join('\n'));

    if(view.panel) state.help=add(scroll,'div','ic-help','Try “What did you miss?” or “Show me a version with exact quotes.”');
    const log = state.log = add(scroll, 'div', 'ic-log');
    log.setAttribute('role', 'log');
    log.setAttribute('aria-label', 'Coaching with ' + view.agent);
    state.status = add(scroll, 'div', 'ic-status');
    state.status.setAttribute('role', 'status');
    const actions = add(body, 'div', 'ic-actions');
    const use = state.use = add(actions, 'button', 'ic-use', view.panel ? 'Draft instructions' : 'Use for future runs');
    state.cost = add(actions, 'span', 'ic-cost');
    const composer = add(body, 'div', 'ic-composer');
    const input = state.input = add(composer, 'textarea', 'ic-input');
    input.rows = 2;
    input.maxLength = 2000;
    input.id = 'wi-feedback';
    input.placeholder = 'What went wrong? Ask for a revision…';
    input.setAttribute('aria-label', 'Coach ' + view.agent + ' on step ' + view.step);
    input.setAttribute('aria-description', 'Up to 2,000 characters. Enter sends. Shift+Enter adds a line.');
    const send = state.send = add(composer, 'button', 'ic-send', 'SEND');
    send.dataset.tip = 'Enter sends · Shift+Enter adds a line';
    const dismiss = () => {
      if (current !== state) return;
      close();
      state.view.onClose();
    };
    back.onclick = dismiss;
    function key(ev) {
      if (ev.isComposing || ev.defaultPrevented) return;
      if (ev.key === 'Escape') {
        ev.preventDefault();
        ev.stopPropagation();
        dismiss();
      } else if (ev.target === input && ev.key === 'Enter' && !ev.shiftKey) {
        ev.preventDefault();
        ev.stopPropagation();
        if (!ev.repeat) send.click();
      }
    }
    head.addEventListener('keydown', key);
    body.addEventListener('keydown', key);
    input.addEventListener('input', () => {
      if (current !== state) return;
      buttons(state);
      state.view.onDraft(input.value);
    });
    send.onclick = () => {
      if (current !== state || send.disabled) return;
      send.disabled = use.disabled = true;
      state.view.onSend(input.value.trim());
    };
    use.onclick = () => {
      if (current !== state || use.hidden || use.disabled) return;
      send.disabled = use.disabled = true;
      state.view.onUse();
    };
    return state;
  }

  function buttons({ input, send, use, view }) {
    const draft = input.value.trim();
    send.disabled = !!view.busy || !draft || input.value.length > input.maxLength;
    use.disabled = !!view.busy || !!draft;
    use.dataset.tip = draft ? 'Send or clear your draft first' : 'Draft an instruction for review';
  }

  function open(view) {
    const panel = view.panel || document.getElementById('chat-panel');
    if (!panel) return false;
    const fresh = !current || current.panel !== panel || current.view.key !== view.key;
    if (fresh) {
      close();
      current = mount(panel, view);
    }
    current.view = view;
    const { input, log, scroll, status, cost, use } = current;
    const messages = view.messages || [];
    const turns = JSON.stringify(messages);
    const changed = turns !== current.turns;
    if (changed) {
      current.turns = turns;
      if(current.help)current.help.hidden=!!messages.length;
      log.textContent = '';
      for (const msg of messages) {
        const user = msg.role === 'user';
        const row = add(log, 'div', user ? 'ic-user' : 'ic-agent');
        add(row, 'div', 'ic-speaker', user ? 'COMMANDER' : view.agent);
        const text=add(row, 'div', 'ic-text', msg.text);
        if (!user && view.panel && typeof Chat!=='undefined' && Chat.renderProse) Chat.renderProse(text,msg.text,{files:false});
      }
      use.hidden = !messages.some(m => m.role === 'user') || !messages.some(m => m.role === 'assistant');
      cost.textContent = use.hidden ? 'Each message uses model quota.' : 'Model quota · 1 call per message or proposal.';
    }
    const feedback = view.error || (view.busy ? 'Waiting for a response…' : '');
    const showFeedback = feedback && feedback !== status.textContent;
    status.classList.toggle('ic-error', !!view.error);
    if (status.textContent !== feedback) status.textContent = feedback;
    if (input.value !== (view.draft || '')) input.value = view.draft || '';
    buttons(current);
    if (fresh) input.focus({ preventScroll: true });
    if ((changed && messages.length) || showFeedback) scroll.scrollTop = scroll.scrollHeight;
    return true;
  }

  return { open, close };
})();
