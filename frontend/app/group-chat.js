/* Group DM UI: backend-owned membership, dispatch and transcript; direct COMMS stays intact. */
'use strict';
const GroupChat = (() => {
  let active = null, group = null, root, timer, replyTo = null, roster = [], selected = [];
  const sending = new Map();   // group id -> the message on its way there (its end)
  let aimed = '';
  const aims = new Map();   // group id -> whom its unsent words answer ({ replyTo, selected })
  // …as the draft of those words keeps it (composer.js saves it with them and gives it back when StarNet opens again); null = the group
  function aimOf(id, text) {
    const a = active?.id === id ? { replyTo, selected } : aims.get(id);
    const to = a?.selected.length ? { replyTo: a.replyTo || null, selected: a.selected.slice() } : null;
    // Only the composer supplies the saved (key-redacted) draft. Don't persist another copy of its words.
    const draft = mentionDrafts.get(id);
    if (!draft || draft.text !== text) return to;
    return { ...to, picks: draft.picks.map(({ at, handle, agentId }) => ({ at, handle, agentId })) };
  }
  function aimAt(id, to, text = '') {
    const who = to && Array.isArray(to.selected) ? to.selected.map(String) : [], a = { replyTo: who.length && to.replyTo ? String(to.replyTo) : null, selected: who };
    mentionDrafts.delete(id);
    if (Array.isArray(to?.picks)) {
      const picks = to.picks.filter(p => Number.isInteger(p?.at) && p.at >= 0 && typeof p.agentId === 'string' &&
        typeof p.handle === 'string' && text.startsWith('@' + p.handle, p.at));
      if (picks.length) mentionDrafts.set(id, { text, picks });
    }
    aims.set(id, a);
    if (active?.id === id) { ({ replyTo, selected } = a); recipientLabel(); }
  }
  let generation = 0, lastPaint = '', notice = '';
  // One unconfirmed action per conversation. A lost response survives navigating away and back.
  const unconfirmed = new Map();
  let openedFileUrl = null, openedFile = null;
  // the ADD AGENTS window: which session it edits, and its repaint (so a member who joins by @mention shows in it)
  let pickerFor = null, pickerRepaint = null;
  // the @ menu over the composer: its rows, the highlighted one, and the "@que" being typed
  let mentionItems = [], mentionSel = 0, mentionCtx = null, mentionBusy = false;
  const inspectOpen = new Set();   // approval promptIds whose INSPECT panel the Commander opened (survives a re-render)
  const sharedAttachments = new Map();
  const $ = id => document.getElementById(id);
  const uid = () => crypto.randomUUID();
  const h = (tag, attrs = {}, value) => {
    const e = document.createElement(tag);
    for (const [key, v] of Object.entries(attrs)) { if (key.startsWith('on')) e.addEventListener(key.slice(2), v); else if (key === 'class') e.className = v; else e.setAttribute(key, v); }
    if (value != null) e.textContent = value;
    return e;
  };
  const button = (label, fn) => h('button', { type: 'button', class: 'bb', onclick: () => Promise.resolve().then(fn).catch(showError) }, label);
  /* THE QUESTION CARD (group chat) reads at a glance and stays fluid (Andrew 2026-10-13: "tiny … unorganized and long and
     not even summarized" / "easy to comprehend and fluid"): who asks · the question, three lines at most (the answers are
     the keys under it; the whole question is one tap away) · the answers as full-width keys, the agent's suggestion lit
     and ★-marked · one plain line on how to answer · the reason and the draft folded on one line. Rebuilt only when ITS
     question changes (paint reconciles), so focus, hover, an open fold and a press survive the 900 ms poll. */
  const openFolds = new Set(), openWholes = new Set();
  const questionCards = new Map(), stateRows = new Map();   // keyed, reused while unchanged (paint reconciles them)
  // the message box as items: at each item an option is matched WHOLE (longest first, so an option that itself contains
  // ";" stays one pick and never lights a shorter one inside it); anything else the Commander typed is kept as written
  function pickItems(value, options) {
    const text = String(value || ''), sorted = options.slice().sort((a, b) => b.length - a.length), items = [];
    let i = 0;
    while (i < text.length) {
      while (i < text.length && /[\s;]/.test(text[i])) i++;
      if (i >= text.length) break;
      const hit = sorted.find(o => o && text.startsWith(o, i) && /^\s*(?:;|$)/.test(text.slice(i + o.length)));
      if (hit) { items.push({ option: hit, text: hit }); i += hit.length; continue; }
      const j = text.indexOf(';', i);
      items.push({ option: null, text: (j < 0 ? text.slice(i) : text.slice(i, j)).trim() }); i = j < 0 ? text.length : j;
    }
    return items;
  }
  function pickedIn(value, options) { return new Set(pickItems(value, options).filter(x => x.option).map(x => x.option)); }
  function togglePick(value, option, options) {
    let items = pickItems(value, options);
    if (items.some(x => x.option === option)) items = items.filter(x => x.option !== option); else items.push({ option, text: option });
    return items.map(x => x.text).filter(Boolean).join('; ');
  }
  // a pick-several key shows ✓ exactly when its answer is in the message box — the box is the truth (you may edit it)
  function syncPicks(card) {
    if (!card || !card._picks) return;
    const box = $('chat-input'), on = pickedIn(box && box.value, [...card._picks.keys()]);
    for (const [option, key] of card._picks) {
      const pressed = on.has(option);
      key.setAttribute('aria-pressed', pressed ? 'true' : 'false');
      key.textContent = (pressed ? '✓ ' : '') + (key._star ? '★ ' : '') + option;
    }
  }
  // "Show the whole question" shows exactly while the question is clamped; a question that cannot be measured (the strip
  // is hidden) keeps its key — re-measured whenever the strip changes size
  const wholeObserver = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(list => requestAnimationFrame(() => { for (const e of list) { const c = e.target.closest && e.target.closest('.gc-question'); if (c && c._fit) c._fit(); } })) : null;
  function questionCard(groupId, q) {
    const who = name(q.agentId), color = colorOf(q.agentId);
    const card = h('div', { class: 'gc-question', role: 'group', 'aria-label': who + ' asks you a question' });
    if (color) card.style.setProperty('--gc-c', color);
    const text = h('p', { class: 'gc-q-text' }, q.question);
    // who asks (and its place in a batch: one more tap ends it), then a cue when more is waiting below in the strip
    const seq = Number(q.total) > 1 && Number(q.ordinal) > 0 ? ' (' + q.ordinal + ' of ' + q.total + ')' : '';
    const cue = h('span', { class: 'gc-q-cue' });
    const whoLine = h('div', { class: 'gc-q-who' }); whoLine.append(who + ' asks' + seq, cue); card._cue = cue;
    card.append(whoLine, text);
    const whole = h('button', { type: 'button', class: 'gc-q-whole' }, '▸ Show the whole question');
    const setWhole = open => { card.classList.toggle('whole', open); whole.textContent = open ? '▾ Show less' : '▸ Show the whole question'; if (open) openWholes.add(q.id); else openWholes.delete(q.id); };
    whole.addEventListener('click', () => setWhole(!card.classList.contains('whole')));
    card.append(whole);
    if (openWholes.has(q.id)) setWhole(true);
    card._fit = () => { if (card.classList.contains('whole')) return; if (text.clientHeight > 0 && text.scrollHeight <= text.clientHeight + 2) whole.setAttribute('hidden', ''); else whole.removeAttribute('hidden'); };
    if (wholeObserver) wholeObserver.observe(text);
    const options = Array.isArray(q.options) ? q.options : [];
    const pickMany = q.multiSelect || q.mode === 'conversation';
    // the SAME law as the one-on-one card: the Commander's own history (a real count) outranks the agent's guess
    const g = q.grounded && Array.isArray(q.grounded.options) ? q.grounded.options.filter(o => options.includes(o)) : [];
    const gCount = Number(q.grounded && q.grounded.count) || 0, useGrounded = g.length > 0 && gCount >= 2 && q.mode !== 'conversation';
    const starred = useGrounded ? g : (q.recommended && options.includes(q.recommended) && q.mode !== 'conversation' ? [q.recommended] : []);
    const choices = h('div', { class: 'gc-question-choices' }), keys = [];
    const starLine = useGrounded ? (g.length > 1 ? ' ★ are your usual picks (chosen ' + gCount + '+ times before).' : ' ★ is your usual pick (chosen ' + gCount + ' times before).')
      : starred.length ? ' ★ is ' + who + '\'s suggestion.' : '';
    const howTo = q.multiSelect ? 'Pick all that apply, then send your answer below.' + starLine
      : q.mode === 'conversation' && options.length ? 'Tap a starting point or type your answer below, then send it.'
      : options.length ? 'Tap an answer, or type your own below.' + starLine : 'Type your answer below.';
    const hint = h('div', { class: 'gc-q-hint' }, howTo);
    let sending = false;   // one answer in flight per card, whatever fires the click
    for (const option of options) {
      const lit = starred.includes(option);
      const key = h('button', { type: 'button', class: 'gc-q-choice' + (lit ? ' lit' : '') }, (lit ? '★ ' : '') + option);
      key._star = lit;
      if (pickMany) key.setAttribute('aria-pressed', 'false');
      key.addEventListener('click', () => Promise.resolve().then(async () => {
        if (!pickMany) {
          // one tap answers: every key waits while it is on its way (no second answer), a refusal frees them again
          if (sending) return; sending = true;
          for (const k of keys) k.disabled = true; key.classList.add('chosen'); hint.textContent = 'Sending your answer…';
          try {
            const r = await answerQuestion(groupId, q.id, option);
            // the pressed key leaves with its card: the keyboard lands in the message box, never on <body>
            const a = document.activeElement; if ((!a || a === document.body || !a.isConnected) && $('chat-input')) $('chat-input').focus();
            return r;
          } catch (e) { sending = false; for (const k of keys) k.disabled = false; key.classList.remove('chosen'); hint.textContent = howTo; throw e; }
        }
        // pick several: each tap toggles that answer in the message box (the key keeps the focus); the keys follow the box
        const input = $('chat-input');
        input.value = togglePick(input.value, option, options);
        syncPicks(card);
      }).catch(showError));
      keys.push(key); choices.append(key);
    }
    if (pickMany) card._picks = new Map(options.map((o, i) => [o, keys[i]]));
    if (options.length) card.append(choices);
    card.append(hint);
    const folds = h('div', { class: 'gc-q-folds' });
    if (q.reason) folds.append(questionFold(card, q.id + ':why', 'Why ' + who + ' is asking', q.reason, ''));
    if (q.sample) folds.append(questionFold(card, q.id + ':draft', 'See the draft ' + who + ' suggests', q.sample, 'gc-q-draft'));
    if (folds.children.length) card.append(folds);
    syncPicks(card);
    return card;
  }
  // the strip's scroller and its layout-px scale (TEXT SIZE is a body zoom)
  function trayScroller(node) { return node && node.closest ? node.closest('.gc-tray-scroll') : null; }
  function layoutScale(sc) { return sc.offsetHeight ? (sc.getBoundingClientRect().height / sc.offsetHeight) || 1 : 1; }
  // a labelled fold; the open/closed choice is remembered by key. Opening one brings its text into view only as far as the
  // card's top (the question) stays on screen, and closing it gives the strip back its place. A fold re-opened from memory
  // when its card is rebuilt never scrolls.
  function questionFold(card, key, label, text, cls) {
    const fold = h('details', { class: 'gc-q-more' });
    fold.append(h('summary', {}, label), h('p', { class: cls || '' }, text));
    let restoring = openFolds.has(key), before = null;
    if (restoring) fold.open = true;
    fold.addEventListener('toggle', () => {
      if (restoring) { restoring = false; return; }
      if (fold.open) openFolds.add(key); else openFolds.delete(key);
      if (openFolds.size > 50) openFolds.delete(openFolds.values().next().value);
      const sc = trayScroller(fold); if (!sc) return;
      if (!fold.open) { if (before != null) sc.scrollTop = before; before = null; return; }
      before = sc.scrollTop;
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => {
        const k = layoutScale(sc), box = sc.getBoundingClientRect();
        const below = (fold.getBoundingClientRect().bottom - box.bottom) / k, room = (card.getBoundingClientRect().top - box.top) / k - 4;
        if (below > 0 && room > 0) sc.scrollTop += Math.min(below, room);
      });
    });
    return fold;
  }
  function say(text) { notice = text; const line = $('gc-notice'); if (line && line.textContent !== text) line.textContent = text; return true; }
  function showError(e) {
    say(e.message || String(e));
    // a direct chat has no group notice line on screen: say it where the Commander is looking
    if (active?.conversationMode !== 'group' && typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(notice, 'bad');
  }
  /* opts.deadlineMs: the read aborts after that long (idle CPU piece 3 fix round 2, 2026-10-20). The station-wide watch is
     an awaited PollGate beat, and its list read had no deadline: a /api/groups read the sidecar accepted and never
     answered (every groupSessions read awaits the durable store's `ready`) held the beat until PollGate abandoned it at
     15 s, and the next beat opened ANOTHER — one more hung socket every 15 s (60 s away) until Chromium's six per host were
     gone and every /api call (saves, runs, HALT) queued behind them. The watch is silent about a failed read and retries
     on its next beat. The open group's poll passes one too (fix round 4): it is a chain that waits for its read, and a
     read that never answered left it waiting for good — never rescheduled, the wake catch-up skipped as "in flight", the
     transcript frozen. A read past its deadline rejects with a TimeoutError, whatever the engine made of the abort.
     THE DEADLINE IS CLEARED ONCE THE READ ANSWERS (fix round 5), as Harness.requestJson's is. It was U.timeoutSignal —
     native AbortSignal.timeout, whose timer cannot be cleared — so every 0.9 s read of the open group left a live signal
     and a pending 15 s timer that later aborted a request long finished: ~16 alive at any moment, ~1.1 extra timer
     wake-ups a second while a group was open. */
  async function api(body, query = '', opts) {
    const deadlineMs = !body && opts && opts.deadlineMs > 0 && typeof AbortController === 'function' ? opts.deadlineMs : 0;
    const deadline = deadlineMs ? new AbortController() : null;
    const deadlineTimer = deadline ? setTimeout(() => deadline.abort(), deadlineMs) : 0;
    const timedOut = () => Object.assign(new Error('The station did not answer in time.'), { name: 'TimeoutError' });
    try {
      let r;
      try { r = await fetch('/api/groups' + query, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : deadline ? { cache: 'no-store', signal: deadline.signal } : { cache: 'no-store' }); }
      catch (e) { if (deadline && deadline.signal.aborted) throw timedOut(); throw e; }
      // the GATE refused this page's key (the ONE reading, Harness.classifyApiFailure: the gate's own code; a bare 401/403 only
      // from a station that names no refusal, or with no Harness loaded): a page it kept its key from says why, never "refresh"
      const refused = typeof Harness !== 'undefined' && Harness && typeof Harness.classifyApiFailure === 'function' ? Harness.classifyApiFailure(r) : null;
      if (refused ? (refused.staleSession || refused.tokenWithheld) : (r.status === 401 || r.status === 403)) {
        throw new Error(refused && refused.tokenWithheld ? refused.tokenWithheld : 'Reconnect to this station by refreshing the page. Your conversation is saved.');
      }
      if (r.status === 404 && !body && !query) throw new Error('Group chat is unavailable on this server. Run the current StarNet backend, then try again.');
      let out;
      try { out = await r.json(); } catch (_) { if (deadline && deadline.signal.aborted) throw timedOut(); throw new Error('The server could not load group chat. Try again.'); }
      if (!r.ok || !out?.ok) throw Object.assign(new Error(out?.error || 'Group request failed'), { refused: r.status >= 400 && r.status < 500 }); return out.result;
    } finally { if (deadlineTimer) clearTimeout(deadlineTimer); }
  }
  function save() { if (typeof App !== 'undefined') { App.persist(); App.refreshRail(); } }
  // Who sits in each group, as the backend last reported it. The rail's per-agent view lists a group
  // under EVERY member, so it reads this instead of the workstream's single agentId (the lead).
  const membersById = new Map();
  function adopt(g) {
    if (g && Array.isArray(g.members)) {
      const before = membersById.get(g.id), next = g.members.slice();
      membersById.set(g.id, next);
      // a member joined or left: whoever's sessions the rail is showing must gain (or lose) this group now, not
      // after a reload. Deferred so the record below is updated first; unchanged members never repaint.
      if (before && before.join('\n') !== next.join('\n') && typeof App !== 'undefined' && App.refreshRail) queueMicrotask(() => App.refreshRail());
    }
    let ws = Workstreams.get(g.id) || Workstreams.adopt({ id: g.id, title: g.title, agentId: g.leadId, kind: 'chat', conversationMode: 'group', lane: 'active', projectRoot: g.projectRoot || null });
    if (ws) {
      ws.conversationMode = 'group'; ws.agentId = g.leadId; ws.title = g.title;
      if (g.projectRoot && ws.projectRoot !== g.projectRoot && Workstreams.setProjectRoot) Workstreams.setProjectRoot(g.id, g.projectRoot);
      if (g.messages) {
        const rows = g.messages.map(m => ({ role: m.author === 'user' ? 'user' : 'assistant', agentId: m.author === 'user' ? undefined : m.author, content: m.content, ts: m.at, ...(m.projectRoot ? { projectRoot: m.projectRoot } : {}), ...(m.artifactIds?.length ? { artifactIds: m.artifactIds.slice() } : {}) }));
        if (Workstreams.setHistory) Workstreams.setHistory(ws, rows); else ws.history = rows;   // the backend's copy IS this chat's history: rows a saved history named are replaced with it, never kept beside it
        ws.runIds = g.turns.filter(t => t.runId).map(t => t.runId);
        const open = Workstreams.activeId && Workstreams.activeId() === g.id;
        ws.lastActiveAt = open ? g.updatedAt : Math.max(ws.lastActiveAt || 0, newsAt(g));
        if (open) ws.lastReadAt = Math.max(ws.lastReadAt || 0, g.updatedAt || 0);   // on screen: read as it lands, like the open one-agent chat
        if (typeof Composer !== 'undefined') Composer.arrived(ws, g);
      }
    }
    return ws;
  }
  // what an unnamed group is called, in the crew list and over the chat: its lead first ('' while its members are not known)
  function namesOf(ws) {
    const members = membersById.get(ws.id) || [], ids = [ws.agentId, ...members.filter(id => id !== ws.agentId)].filter(id => members.includes(id));
    return ids.length < 2 ? '' : ids.slice(0, 2).map(name).join(', ') + (ids.length > 2 ? ' +' + (ids.length - 2) : '');
  }
  /* When a group last had something to read: a message, or a turn that ended. Every change moves updatedAt (a new name, a member, a
     mode), and a group you had read was marked unread for it. The list says it (group-sessions.js); a whole group shows it. */
  function newsAt(g) {
    if (g.newsAt != null || !g.messages) return g.newsAt ?? g.updatedAt ?? 0;
    return Math.max(0, g.messages.at(-1)?.at || 0, ...(g.turns || []).map(t => t.endedAt || 0));
  }
  // the live crew: the station registry first (it is what CREW shows), the backend's roster as the fallback
  function crew() {
    const live = typeof App !== 'undefined' && App.agents ? (App.agents() || []) : [];
    const list = live.length ? live : roster;
    return list.filter(a => a && a.id).map(a => ({ id: a.id, name: String(a.name || a.id) }));
  }
  // CREW's own name first: the backend's roster is a read behind, and a renamed agent has its new name at once
  function name(id) { return id === 'user' ? 'COMMANDER' : ((typeof App !== 'undefined' && App.agents ? App.agents() || [] : []).find(a => a.id === id)?.name || roster.find(a => a.id === id)?.name || id); }
  // an agent was renamed (Chat.refreshAgentIdentity): nothing in the group's own record moved, so it is painted again here
  function crewChanged() {
    if (!root || !group || group.id !== active?.id) return;
    lastPaint = ''; paint(); recipientLabel(); setGroupPlaceholder();
  }
  function colorOf(id) { const c = typeof App !== 'undefined' && App.agents ? App.agents().find(a => a.id === id)?.color : ''; return /^#[0-9a-f]{3,8}$/i.test(c || '') ? c : ''; }
  // Use the same skin and loading silhouette as CREW, including custom uniforms.
  function portrait(a, width = 32, height = 38) {
    const pic = h('span', { class: 'gc-pic', 'aria-hidden': 'true' });
    if (typeof AgentPortraits !== 'undefined' && AgentPortraits.thumbHTML) {
      const agent = typeof App !== 'undefined' && App.agents?.().find(x => x.id === a.id);
      pic.innerHTML = AgentPortraits.thumbHTML(agent || a, width, height, 'gc-av');
    }
    return pic;
  }
  /* The group header: EVERY member by name in their roster colour (lead first), the count, and the + key (Andrew 10-04:
     "you cant even tell when the groupchat is there, it does not show all the agents"). No GROUP word in front of them —
     the names and the count say it (the no-shrunken-chips law, 10-13; walk 10-14 #18). ONE line: names that do not fit
     fold into "+N", which opens the full list, so a name never drops alone onto a second line. */
  function participantsHeader(element, ids, paused, leadId) {
    const order = leadId && ids.includes(leadId) ? [leadId, ...ids.filter(id => id !== leadId)] : ids.slice();
    const sig = JSON.stringify([leadId, paused, order.map(id => [id, name(id), colorOf(id)])]);
    if (element._gcSig === sig) return;
    element._gcSig = sig;
    const summary = order.map(id => name(id) + (id === leadId ? ' (lead)' : '')).join(', ');
    const people = h('button', { type: 'button', class: 'gc-people', title: summary, 'aria-label': 'Agents in this chat: ' + summary + '. Add or remove agents or change lead', onclick: () => picker(true) });
    for (const id of order) {
      const p = h('span', { class: 'gc-person' + (id === leadId ? ' lead' : '') });
      p.append(portrait({ id }, 24, 28), h('span', { class: 'gc-name' }, name(id)));
      const c = colorOf(id); if (c) p.style.color = c;
      people.append(p);
    }
    const more = h('span', { class: 'gc-more', hidden: '' }); people.append(more);
    element.replaceChildren(people, h('span', { class: 'gc-count' }, ids.length + (ids.length === 1 ? ' agent' : ' agents')));
    if (paused) element.append(h('small', {}, 'Paused'));
    fitPeople(people);
  }
  // one line of names: hide from the end until it fits, and say how many are folded away
  function fitPeople(people) {
    if (!people || typeof people.querySelectorAll !== 'function' || !people.isConnected) return;
    const persons = [...people.querySelectorAll('.gc-person')], more = people.querySelector('.gc-more');
    people.classList.toggle('gc-folded', false);
    people.classList.toggle('gc-tight', false);
    people.classList.toggle('gc-cut', false);
    for (const p of persons) p.hidden = false;
    if (more) more.hidden = true;
    // If names wrap, reclaim the redundant count before folding members into +N.
    if (people.scrollHeight > people.clientHeight + 1) people.classList.add('gc-tight');
    let hidden = 0;
    while (people.scrollHeight > people.clientHeight + 1 && hidden < persons.length - 1) {
      persons[persons.length - 1 - hidden].hidden = true; hidden++;
      if (more) { more.hidden = false; more.textContent = '+' + hidden; }
      if (hidden === persons.length - 1) people.classList.add('gc-folded');
    }
    // the last name left is still cut: the key beside it says its short form
    const last = persons[0]?.querySelector('.gc-name');
    if (last && last.scrollWidth > last.clientWidth + 1) people.classList.add('gc-cut');
  }
  /* Per-row description for the picker (the row's hover tip, never a line under the name): the class tagline when the agent was recruited from the
     catalog, otherwise its role. Never invented — blank beats a made-up job title. */
  function describe(id) {
    const a = typeof App !== 'undefined' && App.agents ? App.agents().find(x => x.id === id) : null; if (!a) return '';
    const spec = a.specialtyId && typeof Specialties !== 'undefined' && Specialties.get ? Specialties.get(a.specialtyId) : null;
    return spec?.tagline || (a.role === 'overseer' || id === 'agent' ? 'the overseer' : a.role || '');
  }
  // The choice belongs to this conversation. Opening an old group never opts it into extra runs.
  const replyModes = ['lead', 'discussion', 'independent'];
  let mode = 'lead';
  const modeKey = id => 'starnet.gc.mode.' + id;
  function restoreMode(id) {
    mode = savedMode(id);
    showMode();
  }
  function savedMode(id) {
    let saved;
    try { saved = localStorage.getItem(modeKey(id)); } catch (_) {}
    return replyModes.includes(saved) ? saved : 'lead';
  }
  function showMode(route = addresses($('chat-input')?.value)) {
    const info = $('gc-mode-info'), g = group?.id === active?.id ? group : null;
    const pending = g?.questions?.find(q => q.state === 'pending');
    const files = pending && typeof Composer !== 'undefined' && Composer.hasAttachments?.(active.id);
    const { addressed, everyone, recipients } = route;
    const lead = g?.leadId ? name(g.leadId) : 'Lead', count = g?.members.length || 0;
    const effective = everyone && mode === 'lead' ? 'discussion' : mode;
    const answering = pending && !addressed && !files && (!recipients.length || recipients.includes(pending.agentId));
    const next = !g ? 'Replies' : answering ? 'Answering ' + name(pending.agentId)
      : addressed && !everyone ? route.mentions : recipients.length ? 'To ' + recipients.map(name).join(', ')
      : count < 2 || effective === 'lead' ? lead + ' replies'
      : effective === 'discussion' ? 'All in order' : 'Separate replies';
    if (info.textContent !== next) info.textContent = next;
    const compact = $('gc-short');
    const brief = answering ? name(pending.agentId) : addressed && !everyone ? route.mentions
      : recipients.length ? recipients.map(name).join(', ') : effective === 'lead' ? lead
      : effective === 'discussion' ? 'In order' : 'Separate';
    if (compact.textContent !== brief) compact.textContent = brief;
    const trigger = $('gc-audience'), menu = $('gc-modes');
    const override = addressed || recipients.length || answering;
    const title = override ? 'Default replies' : 'Who replies?';
    const hint = addressed ? 'Your @mention takes priority.' : answering ? 'This answers a pending question.'
      : recipients.length ? 'Choosing a default clears this target.' : '';
    const detail = pending && files && !addressed ? 'New request · ' + name(pending.agentId) + ' is waiting' : next;
    const signature = JSON.stringify([lead, count, mode, title, detail, hint]);
    if (trigger._gcSig === signature) { setGroupPlaceholder(route); return; }
    trigger._gcSig = signature;
    trigger.setAttribute('aria-label', title + ' · ' + detail);
    trigger.setAttribute('data-tip', detail + ' · ' + title);
    const head = $('gc-mode-head'), summary = hint || title;
    if (summary !== head.textContent) head.textContent = summary;
    const labels = [
      [lead + ' only', 'Use @name to ask someone else.'],
      ['Everyone in order', 'Each agent sees the earlier replies.'],
      ['Separate answers', 'Agents answer separately. ' + lead + ' compares them in one extra turn.']
    ];
    replyModes.forEach((key, i) => {
      const control = $('gc-mode-' + key);
      const [label, note] = labels[i];
      if (control.children[0].textContent !== label) control.children[0].textContent = label;
      if (control.children[1].textContent !== note) control.children[1].textContent = note;
      control.setAttribute('aria-pressed', String(key === mode));
    });
    // A one-person group cannot take turns. Keep its preference for when another agent joins.
    trigger.hidden = count < 2;
    if (trigger.hidden && !menu.hidden) closeAudience();
    setGroupPlaceholder(route);
  }
  // Keep the menu, hint and dispatch in agreement. Quoted examples and code are not addresses.
  function addressText(value) {
    return String(value || '').trim().replace(/```[\s\S]*?```|`[^`]*`/g, '').replace(/^>.*$/gm, '');
  }
  // Who the words name, read as the station reads them (group-sessions.js recipients): a picked name is that agent, and a typed
  // one is the longest name on the crew the words start with. "@SCOUT 2" said "@SCOUT" here, and two agents were shown as one.
  function addressees(value, plain) {
    const box = $('chat-input'), all = crew(), out = new Set();
    if (active && box && box.value === value) editMentions(active.id, value, box.selectionEnd);
    const picks = new Map((active ? mentionBindings(active.id, value) : []).map(p => [p.at, p.agentId]));
    for (const m of plain.matchAll(/(?:^|\s)@(?=[\w-])/g)) {
      const at = m.index + m[0].length - 1, rest = plain.slice(at + 1), handle = rest.match(/^[\w-]+/)[0];
      const hits = all.filter(a => rest.slice(0, a.name.length).toLowerCase() === a.name.toLowerCase() && !/[\w-]/.test(rest.charAt(a.name.length)));
      const best = Math.max(0, ...hits.map(a => a.name.length)), exact = best > handle.length ? [] : all.filter(a => a.id === handle);
      const found = exact.length ? exact : hits.filter(a => a.name.length === best), here = found.filter(a => group?.members.includes(a.id));
      const one = picks.get(at) || (here.length === 1 ? here : found.length === 1 ? found : [])[0]?.id;
      out.add('@' + (one ? name(one) : handle));
    }
    return [...out];
  }
  function addresses(value, aim = { selected, replyTo }) {
    const plain = addressText(value);
    const addressed = /(?:^|\s)@(?=[\w-])/.test(plain), everyone = /(?:^|\s)@all(?![\w-])/i.test(plain);
    // A typed address overrides both parts of a clicked reply until that address is deleted.
    const handles = addressed && !everyone ? addressees(value, plain) : [];
    const mentions = handles.length === 1 ? handles[0] : handles.length + ' mentioned';
    return { addressed, everyone, mentions, recipients: addressed ? [] : aim.selected, reply: addressed ? null : aim.replyTo };
  }
  function closeAudience(focus = false) {
    $('gc-modes').hidden = true;
    const trigger = $('gc-audience');
    trigger.setAttribute('aria-expanded', 'false');
    if (focus) trigger.focus();
  }
  function mountAudience(bar) {
    const trigger = h('button', { type: 'button', id: 'gc-audience', 'aria-expanded': 'false', 'aria-controls': 'gc-modes', hidden: '' });
    trigger.append(h('span', { id: 'gc-mode-info', role: 'status', 'aria-atomic': 'true' }), h('span', { id: 'gc-short', 'aria-hidden': 'true' }));
    const menu = h('div', { id: 'gc-modes', class: 'gc-popup scrolly', role: 'group', 'aria-label': 'Who replies by default', hidden: '' });
    menu.append(h('div', { id: 'gc-mode-head', class: 'gc-pop-head' }));
    function open() {
      closeMentions();
      trigger.setAttribute('aria-expanded', 'true');
      menu.hidden = false;
      $('gc-mode-' + mode).focus();
    }
    trigger.addEventListener('click', () => menu.hidden ? open() : closeAudience());
    trigger.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); open(); }
    });
    menu.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeAudience(true); return; }
      if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
      const i = replyModes.findIndex(key => e.target === $('gc-mode-' + key));
      if (i < 0) return;
      const n = replyModes.length;
      const j = ['ArrowUp', 'ArrowLeft'].includes(e.key) ? (i + n - 1) % n
        : ['ArrowDown', 'ArrowRight'].includes(e.key) ? (i + 1) % n
        : e.key === 'Home' ? 0 : e.key === 'End' ? n - 1 : -1;
      if (j < 0) return;
      e.preventDefault(); e.stopPropagation();
      $('gc-mode-' + replyModes[j]).focus();
    });
    for (const key of replyModes) {
      const choose = h('button', { type: 'button', class: 'gc-option', id: 'gc-mode-' + key, onclick: () => {
        if (active?.conversationMode !== 'group') return;
        mode = key; selected = []; replyTo = null;
        try { localStorage.setItem(modeKey(active.id), key); } catch (_) {}
        closeAudience(); recipientLabel(); $('chat-input').focus();
      } });
      choose.append(h('span', { class: 'gc-option-name' }), h('span', { class: 'gc-detail' }));
      menu.append(choose);
    }
    const outside = e => {
      if (!menu.hidden && !trigger.contains(e.target) && !menu.contains(e.target)) closeAudience();
    };
    document.addEventListener?.('pointerdown', outside, true);
    document.addEventListener?.('focusin', outside);
    $('gc-header').append(trigger);
    bar.append(menu);
  }

  // Track the reader rather than measuring the bottom again after a draft or a preview changes height.
  let following = true, unseen = false, lastTail = '', tailObserver;
  function syncLatest(log) {
    const jump = $('gc-latest'); if (!jump) return;
    jump.hidden = following || log.scrollHeight <= log.clientHeight + 2;
    const label = unseen ? 'New messages ↓' : 'Latest ↓';
    if (jump.textContent !== label) jump.textContent = label;
    jump.setAttribute('aria-label', unseen ? 'Jump to newest messages' : 'Scroll to latest');
  }
  function goLatest(log) {
    following = true; unseen = false; log.scrollTop = log.scrollHeight;
    syncLatest(log);
  }
  function bindScroll(log) {
    log.addEventListener('scroll', () => {
      if (!log.clientHeight || root.hidden) return;
      following = log.scrollHeight - log.scrollTop - log.clientHeight <= 3;
      if (following) unseen = false;
      syncLatest(log);
    }, { passive: true });
    const resize = () => {
      if (!root.hidden && log.clientHeight && following) log.scrollTop = log.scrollHeight;
      syncLatest(log);
    };
    log.addEventListener('load', resize, true);
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(resize).observe(log);
      tailObserver = new ResizeObserver(resize);
    }
    const nav = h('div', { class: 'gc-nav' });
    nav.append(h('button', { type: 'button', id: 'gc-latest', hidden: '', onclick: () => goLatest(log) }, 'Latest ↓'));
    log._resetView = id => {
      following = true; unseen = false; lastTail = '';
      if (tailObserver) { tailObserver.disconnect(); tailObserver.target = null; }
      $('gc-latest').hidden = true;
      if (id) restoreMode(id);
    };
    return nav;
  }
  function readerPosition(log) {
    if (following || !log.clientHeight || !log.getBoundingClientRect) return null;
    const top = log.getBoundingClientRect().top;
    for (const node of log.children) {
      const box = node.getBoundingClientRect();
      if (box.bottom > top + 1) return { node, top: box.top - top, scroll: log.scrollTop };
    }
    return null;
  }
  function settleTranscript(log, anchor, tail) {
    if (tailObserver && tailObserver.target !== log.lastElementChild) {
      tailObserver.disconnect();
      tailObserver.target = log.lastElementChild;
      if (tailObserver.target) tailObserver.observe(tailObserver.target);
    }
    if (following) goLatest(log);
    else {
      if (lastTail && tail !== lastTail) unseen = true;
      if (anchor) {
        if (anchor.node.isConnected) {
          const drift = anchor.node.getBoundingClientRect().top - log.getBoundingClientRect().top - anchor.top;
          if (Math.abs(drift) > .5) log.scrollTop += drift / layoutScale(log);
        } else log.scrollTop = anchor.scroll;
      }
      syncLatest(log);
    }
    lastTail = tail;
  }
  function init() {
    if (root) return;
    const bar = $('comms-idbar'); if (!bar) return;
    root = h('section', { id: 'group-chat', 'aria-label': 'Group conversation', hidden: '' });
    const header = h('div', { id: 'gc-header', class: 'gc-header', hidden: '' });
    header.append(h('div', { id: 'gc-members' }));
    const addAgents = button('+ Add agents', () => picker(true)); addAgents.id = 'gc-add-agents';
    bar.append(header);
    mountAudience(bar);
    bar.append(addAgents);
    /* THE TRAY (2026-10-10, Andrew: "wtf is this share BS … the user can't minimize that"). The shared-files shelf (40%),
       the pending questions (50%) and the turn-state rows (45%) used to stack under the transcript with caps adding up to
       135% — enough to squeeze the conversation to nothing, and the shelf (no overflow) spilled chips under the composer
       where they could not be clicked. Now everything below the transcript lives in ONE tray with ONE budget: the
       transcript always keeps most of the panel. Inside it, what needs the Commander (questions, approvals, live turns)
       scrolls first; the shared files fold to a single "▤ SHARED FILES · N" line that opens on click (remembered per group);
       an opened file shows in its own preview — no longer inside the shelf, so a message attachment previews even in a
       group with no shared files (that was the bug: the preview's parent was hidden whenever the shelf was empty). */
    const files = h('div', { class: 'gc-files' });
    files.append(h('button', { type: 'button', id: 'gc-files-tog', 'aria-expanded': 'false', onclick: () => toggleFiles() }), h('div', { id: 'gc-files', hidden: '' }));
    const preview = h('div', { id: 'gc-preview' });
    const transcript = h('div', { id: 'gc-log', role: 'log', 'aria-label': 'Group messages', 'aria-live': 'polite', class: 'scrolly' });
    const questions = h('div', { id: 'gc-questions' });
    const states = h('div', { id: 'gc-states', 'aria-live': 'polite' });
    const recipient = h('div', { id: 'gc-recipients' });
    // the @ menu is the COMPOSER's, not the group's: it sits over the message box in a direct chat too, so
    // "@finn" works from any chat (a direct chat becomes a group the moment a second agent is picked)
    const mentions = h('div', { id: 'gc-mentions', class: 'gc-popup', hidden: '', role: 'listbox', 'aria-label': 'Mention an agent' });
    $('chat-input').addEventListener('input', () => { autocomplete(); leaveAttempt($('chat-input').value); if (active?.conversationMode === 'group') recipientLabel(); for (const c of questionCards.values()) syncPicks(c); });
    $('chat-input').addEventListener('selectionchange', () => {
      if (mentionCtx && !mentionBusy && !sameMention()) closeMentions();
    });
    $('chat-input').addEventListener('blur', () => setTimeout(() => { if (!mentionBusy && document.activeElement !== $('chat-input') && !$('gc-mentions')?.contains?.(document.activeElement)) closeMentions(); }, 150));
    const tray = h('div', { id: 'gc-tray', class: 'gc-tray' }), trayScroll = h('div', { class: 'gc-tray-scroll scrolly' });
    trayScroll.append(questions, states, preview); tray.append(trayScroll, files);
    trayScroll.addEventListener('scroll', () => trayEdge(trayScroll), { passive: true });

    root.append(transcript, tray, recipient, h('div', { id: 'gc-notice', role: 'status' }));
    tray.before(bindScroll(transcript));
    $('chat-log').before(root);
    ($('chat-inputrow') || root).append(mentions);
    if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => fitPeople($('gc-header')?.querySelector?.('.gc-people'))).observe($('gc-members'));
    const css = h('style'); css.textContent = `
      #group-chat{position:relative;display:flex;flex:1 1 0;min-width:0;min-height:0;flex-direction:column;overflow:hidden;color:var(--text);background:transparent;padding:0;gap:0}
      #group-chat[hidden],#gc-header[hidden],#group-chat .gc-files[hidden],#group-chat #gc-files[hidden]{display:none}
      #gc-tray{flex:0 1 auto;min-height:0;max-height:45%;display:flex;flex-direction:column}#gc-tray:has(#gc-questions .gc-question){max-height:max(45%,calc(100% - 170px))}#gc-tray:not(:has(.gc-question,.gc-state,#gc-preview:not(:empty),.gc-files:not([hidden]))){display:none}
      #gc-tray .gc-tray-scroll{flex:0 1 auto;min-height:0;overflow-y:auto;scrollbar-color:var(--ph) transparent}
      #gc-tray .gc-tray-scroll.more-below{-webkit-mask-image:linear-gradient(#000 calc(100% - 28px),transparent);mask-image:linear-gradient(#000 calc(100% - 28px),transparent)}
      #comms-idbar{flex:0 0 auto;flex-wrap:nowrap}#comms-idbar.gc-group>.comms-agent-wrap,#comms-idbar.gc-group>#comms-agent-model,#chat-panel #comms-idbar.gc-group>.comms-identity,#chat-panel #comms-idbar.gc-group>.comms-portrait{display:none}
      /* a group has no one face: every skin's idbar rule (VECTOR's portrait well sets display:grid at 2 ids + 3 classes) must lose to this */
      #chat-panel #comms-idbar.gc-group>:is(.comms-agent-wrap,#comms-agent-model,.comms-identity,.comms-portrait){display:none!important}
      #gc-header,#gc-members{display:flex;align-items:center;gap:9px;flex:1;min-width:0;color:var(--ph)}
      #gc-header{container:gc-rail / inline-size}
      #chat-panel #gc-latest{appearance:none;cursor:pointer;font-family:inherit;font-size:var(--sn-type-control,16px);border:1px solid;border-radius:8px}
      #comms-idbar.gc-group{position:relative}
      #gc-audience{display:flex;align-items:center;gap:6px;flex:0 0 auto;max-width:58%;min-width:0;min-height:28px;padding:4px 9px;
        font:inherit;font-size:var(--sn-type-control,16px);color:var(--ph-bright);cursor:pointer;border:1px solid var(--ph-dim);border-radius:8px;background:rgba(0,0,0,.22)}
      #gc-audience svg{flex:none;width:14px;height:14px;color:var(--ph)}
      #gc-audience:not(:has(svg))::after{content:'';width:6px;height:6px;border:solid currentColor;border-width:0 1px 1px 0;transform:translateY(-2px) rotate(45deg)}
      #gc-audience[aria-expanded=true] svg{transform:rotate(180deg)}
      #gc-mode-info{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #chat-panel :is(#gc-audience,#gc-mentions,#gc-modes)[hidden]{display:none!important}
      #gc-modes{top:calc(100% + 5px);right:16px;width:min(340px,100cqw - 42px);max-height:min(540px,var(--comms-fit,55vh));overflow-y:auto}
      #gc-modes .gc-option{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:2px 8px;padding:8px 12px}
      #gc-modes .gc-option-name{font-size:var(--sn-type-control,17px);color:var(--ph-bright);overflow-wrap:anywhere}
      #gc-modes .gc-option[aria-pressed=true]::after{content:'';grid-column:2;grid-row:1;align-self:center;
        border:solid var(--ph);border-width:0 2px 2px 0;width:6px;height:11px;transform:translate(-2px,-1px) rotate(45deg)}
      #gc-modes .gc-detail{grid-column:1/-1;color:var(--text);font-size:var(--sn-type-meta,15px);line-height:1.2;overflow-wrap:anywhere}
      #gc-log .gc-image-omitted{display:block;color:var(--gold);font-size:var(--sn-type-meta,15px);line-height:1.2;margin:0 0 6px;white-space:normal}
      /* Keep the jump button outside the transcript so it can never cover a retry or a file. */
      #group-chat .gc-nav{flex:none;display:flex;justify-content:center}
      #chat-panel #gc-latest{min-height:29px;margin:2px 0;padding:3px 12px;border-color:var(--ph-dim);color:var(--ph-bright);background:var(--panel);box-shadow:0 3px 9px #0007}
      #chat-panel #gc-latest:hover{border-color:var(--ph)}
      @media(max-height:680px){

        #group-chat .gc-nav:has(#gc-latest:not([hidden])){order:-1;height:25px;display:flex;justify-content:center}
        #chat-panel #gc-latest{position:static;min-height:0;padding:1px 12px}
      }
      @media(max-width:600px) and (max-height:600px){
        #screen-game #chat-panel #group-chat #gc-log{padding-block:3px!important}
        #chat-panel #comms-idbar.gc-group{padding-block:3px!important}
        #comms-idbar.gc-group .gc-count{display:none}
        #comms-idbar.gc-group #gc-header{gap:4px}
        #comms-idbar.gc-group .gc-person{max-width:100%;overflow:hidden;text-overflow:ellipsis}
        #comms-idbar.gc-group .gc-more{margin-left:4px}
      }
      #chat-panel #group-chat #gc-latest[hidden]{display:none!important}
      #gc-log>.gc-past-failure{flex:none;display:flex;align-items:center;justify-content:space-between;gap:6px;overflow-wrap:anywhere;padding:6px 10px;color:var(--bad);border-left:2px solid currentColor;background:rgba(0,0,0,.15)}
      #gc-log>.gc-past-failure .bb{flex:none}
      #gc-states .gc-expiry{color:var(--gold);font-size:var(--sn-type-meta,14px)}
      #gc-project{max-width:100%;overflow-wrap:anywhere}
      #gc-log>.gc-comparison{flex:none;display:flex;align-items:center;gap:8px;color:var(--gold);font-size:var(--sn-type-meta,14px);letter-spacing:1.1px;text-transform:uppercase;margin-top:10px}
      #gc-log>.gc-comparison::after{content:'';height:1px;background:rgba(var(--gold-rgb),.32);flex:1}
      #group-chat{container-type:inline-size}
      .gc-count{order:2;flex:none;font-size:var(--sn-type-meta,14px);letter-spacing:.6px;text-transform:uppercase;color:var(--ph-dim);white-space:nowrap}
      #gc-add-agents{flex:0 0 auto;white-space:nowrap}
      .gc-people{display:flex;flex-wrap:wrap;align-items:center;gap:3px 13px;flex:1 1 0;min-width:0;max-height:28px;overflow:hidden;margin:0;padding:0;border:0;background:none;font:inherit;text-align:left;cursor:pointer;color:var(--ph)}
      .gc-person{display:inline-flex;align-items:center;min-width:0;max-width:100%;gap:5px;line-height:28px;letter-spacing:.8px;text-transform:uppercase;color:var(--ph-bright);white-space:nowrap}
      .gc-person[hidden],.gc-more[hidden]{display:none}
      .gc-name{overflow:hidden;text-overflow:ellipsis}
      .gc-people.gc-tight + .gc-count{display:none}
      .gc-people.gc-folded{flex-wrap:nowrap}.gc-people.gc-folded .gc-more{flex:none}
      .gc-pic{display:inline-flex;flex:none;line-height:0}
      .gc-more{display:inline-block;font-size:var(--sn-type-control,16px);line-height:18px;letter-spacing:1px;color:var(--ph)}
      .gc-people:hover .gc-name,.gc-people:hover .gc-more{text-decoration:underline;text-underline-offset:3px}
      @container gc-rail (max-width:360px){#gc-members .gc-count{display:none}#gc-members .gc-people{column-gap:7px}}
      @container gc-rail (max-width:240px){#gc-members .gc-pic{display:none}#gc-members .gc-people{max-height:18px;overflow:hidden}#gc-members .gc-person{line-height:18px}
        #gc-members .gc-person+.gc-person:before{content:'·';color:var(--ph-dim)}#gc-audience{padding-inline:6px;gap:3px}}
      #gc-short{display:none;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #gc-header:has(.gc-cut) #gc-mode-info{display:none}#gc-header:has(.gc-cut) #gc-short{display:block}
      @container gc-rail (max-width:195px){
        #gc-audience{max-width:67%}#gc-mode-info,#gc-members .gc-person .gc-name,#gc-members .gc-person+.gc-person:before{display:none}
        #gc-short{display:block}
        #gc-members .gc-people{column-gap:0;max-height:28px;overflow:hidden}
        #gc-members .gc-person{line-height:28px}#gc-members .gc-person .gc-pic{display:flex}
        #gc-members .gc-more{margin-left:2px}
      }
      @container gc-rail (max-width:112px){#gc-members{display:none}#gc-audience{max-width:100%;margin-left:auto}}
      @container (max-width:305px){#chat-panel #comms-idbar.gc-group{gap:4px;margin-inline:4px}}
      #group-chat .bb,#gc-add-agents{margin:0;padding:3px 8px;min-height:26px;font-size:var(--sn-type-meta,14px);line-height:18px;letter-spacing:1px;border:1px solid var(--ph-faint);border-radius:8px;background:var(--panel2);color:var(--ph);box-shadow:var(--raise)}
      #group-chat .bb:hover,#gc-add-agents:hover{border-color:var(--ph);background:var(--ph-faint)}
      #group-chat :focus-visible,.gc-picker :focus-visible{outline:1px solid var(--ph);outline-offset:2px}
      #gc-log{flex:1 1 0;min-height:0;min-width:0;overflow:auto;padding:8px 12px;display:flex;flex-direction:column;gap:6px;background:transparent;user-select:text;scrollbar-color:var(--ph-dim) transparent}
      #gc-log>.gc-message{flex:0 0 auto;margin:0;overflow-wrap:anywhere;white-space:normal}#gc-log .body{margin:0}
      body #chat-panel #gc-log .gc-message.agent .who{color:var(--gc-c,var(--ph))}
      #gc-log .gc-message .who.gc-who{cursor:pointer;user-select:none;border:0;background:none;padding:0;font:inherit;text-transform:uppercase;text-align:left;width:auto;min-height:0;box-shadow:none}
      #gc-log .gc-message .who.gc-who:hover{color:var(--ph-bright)}
      #gc-log .gc-message .who.gc-who::after{content:' @';opacity:0;font-size:var(--sn-type-meta,14px);letter-spacing:0;transition:opacity .12s}#gc-log .gc-message .who.gc-who:hover::after{opacity:.8}
      body #chat-panel #gc-log>.gc-message.cmsg.agent:not(.tool):not(.consent):not(.turnin):not(.nudge):not(.deliverable)+.gc-message.cmsg.agent:not(.tool):not(.consent):not(.turnin):not(.nudge):not(.deliverable):not(.gc-cont){margin-top:6px}
      body #chat-panel #gc-log>.gc-message.cmsg.agent:not(.tool):not(.consent):not(.turnin):not(.nudge):not(.deliverable)+.gc-message.cmsg.agent:not(.tool):not(.consent):not(.turnin):not(.nudge):not(.deliverable):not(.gc-cont)>.cmsg-head{display:flex;justify-content:flex-start;margin:0 2px 4px}
      body #chat-panel #gc-log>.gc-message.cmsg.agent:not(.tool):not(.consent):not(.turnin):not(.nudge):not(.deliverable)+.gc-message.cmsg.agent:not(.tool):not(.consent):not(.turnin):not(.nudge):not(.deliverable):not(.gc-cont)>.cmsg-head>.who{display:inline-block}
      #gc-log>.gc-masthead{flex:0 0 auto}#gc-log .gc-masthead .bc-name{margin:0 2px}

      body #chat-panel #gc-log .gc-message.agent .who.gc-who:is(:hover,:focus-visible){color:var(--ph-bright);text-shadow:0 0 5px var(--ph-glow)}
      .gc-message.draft .body{opacity:.85}.gc-message.draft .body::after{content:'▌';color:var(--ph);animation:1s steps(1) infinite comms-blink}
      .gc-message .gc-partial{display:block;margin-top:4px;font-size:var(--sn-type-meta,14px);letter-spacing:.5px;color:var(--gold)}
      #gc-log>.gc-retired{flex:0 0 auto}#gc-log>.gc-retired .consent-result{display:block;margin-top:4px}
      #gc-log .gc-start{margin:auto;display:flex;flex-direction:column;align-items:center;gap:10px;color:var(--text);font-size:var(--sn-type-control,16px);text-align:center}
      .gc-start strong{font-weight:normal;color:var(--ph-bright)}
      .gc-start .gc-faces{display:flex;align-items:center;justify-content:center;gap:6px}
      @media(max-height:615px){.gc-start .gc-faces{display:none}}
      #gc-recipients:not(:empty){padding:4px 12px;font-size:var(--sn-type-control,16px);letter-spacing:.8px;text-transform:uppercase;color:var(--ph-dim);display:flex;align-items:center;gap:6px;flex-wrap:wrap}
      #gc-recipients .gc-to{color:var(--ph);overflow-wrap:anywhere}#gc-recipients .bb{font-size:14px!important;min-width:28px;min-height:28px!important;padding:0 6px!important}
      .gc-popup{position:absolute;z-index:90;box-sizing:border-box;min-width:0;padding:6px;border:1px solid rgba(var(--ph-rgb),.32);border-radius:12px;
        color:var(--text);background:var(--gd-pop,var(--panel));box-shadow:0 10px 28px #0007;overscroll-behavior:contain}
      .gc-popup .gc-pop-head,.gc-popup .gc-divider{flex:none;display:flex;align-items:center;justify-content:space-between;gap:5px;
        font-size:var(--sn-type-meta,15px);letter-spacing:1px;text-transform:uppercase;color:var(--ph);padding:6px 10px 9px;overflow-wrap:anywhere}
      .gc-popup .gc-keys{font-size:var(--sn-type-meta,14px);letter-spacing:.3px;color:var(--text);text-transform:none}
      .gc-popup .gc-divider{padding:10px 10px 5px;color:var(--ph-dim)}
      .gc-popup :is(.gc-option,.gc-mention){box-sizing:border-box;width:100%;min-height:38px;padding:4px 10px;margin:0;border:1px solid transparent;border-radius:8px;
        background:rgba(var(--ph-rgb),.035);box-shadow:none;color:var(--text);font:inherit;line-height:1.15;text-align:left;cursor:pointer}
      .gc-popup :is(.gc-option,.gc-mention)+button{margin-top:4px}
      .gc-popup :is(.gc-option,.gc-mention):hover{background:var(--ph-faint)}
      .gc-popup :is([aria-pressed=true],[aria-selected=true]){background:rgba(var(--ph-rgb),.14);border-color:var(--ph-dim)}
      #gc-mentions{bottom:calc(100% + 6px);left:6px;right:6px;display:flex;flex-direction:column;max-height:min(365px,var(--comms-fit,48vh));overflow:hidden}
      #gc-mentions .gc-options{min-height:0;overflow-y:auto;padding:1px;overscroll-behavior:contain}
      #gc-mentions .gc-mention{display:flex;align-items:center;gap:10px}
      #gc-mentions .gc-mention[disabled]{opacity:.6;cursor:wait}
      #gc-mentions .gc-all{display:flex;width:28px;flex:none;align-items:center;justify-content:center}
      #gc-mentions .gc-all .gc-pic+.gc-pic{margin-left:-12px}
      #gc-mentions .gc-mn,#gc-mentions .gc-handle{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #gc-mentions .gc-mn{font-size:var(--sn-type-control,17px);letter-spacing:.6px;color:var(--ph-bright)}
      #gc-mentions .gc-handle{color:var(--ph-dim);font-size:var(--sn-type-meta,14px)}
      #gc-mentions .gc-mt{flex:none;margin-left:auto;font-size:var(--sn-type-meta,15px);letter-spacing:.4px;color:var(--text)}
      #gc-mentions .gc-invite,#gc-mentions [aria-selected=true] .gc-mt{color:var(--ph-bright)}
      #gc-mentions .gc-mention-note{flex:none;padding:8px 10px 4px;line-height:1.15;font-size:var(--sn-type-meta,15px);color:var(--text)}
      @container (max-width:360px){#gc-mentions .gc-keys{display:none}#gc-mentions .gc-mention{padding-inline:6px;gap:6px}}
      .gc-files{flex:0 4 auto;display:flex;flex-direction:column;min-height:30px;border-top:1px solid var(--ph-faint);font-size:var(--sn-type-meta,14px);background:linear-gradient(rgba(0,0,0,.18),rgba(0,0,0,.04))}
      #gc-files-tog{flex:0 0 auto;display:flex;align-items:center;gap:8px;width:100%;min-height:30px;margin:0;padding:4px 12px;border:0;border-radius:0;background:none;box-shadow:none;font:inherit;font-size:var(--sn-type-meta,14px);letter-spacing:1px;text-transform:uppercase;text-align:left;color:var(--ph-dim);cursor:pointer}
      #gc-files-tog:hover,#gc-files-tog[aria-expanded=true]{color:var(--ph)}#gc-files-tog .gc-files-n{color:var(--ph-bright)}#gc-files-tog .gc-files-caret{margin-left:auto}
      #gc-files{flex:0 1 auto;min-height:0;max-height:132px;overflow-y:auto;display:flex;align-items:center;align-content:flex-start;gap:6px;flex-wrap:wrap;padding:0 12px 8px;scrollbar-color:var(--ph-dim) transparent}
      #gc-files .gc-file{display:inline-flex;align-items:baseline;gap:5px;max-width:100%;margin:0;padding:2px 8px;min-height:28px;font-size:var(--sn-type-meta,14px);letter-spacing:.3px;border:1px solid var(--ph-faint);border-radius:8px;background:rgba(var(--ph-rgb),.03);color:var(--ph);cursor:pointer;box-shadow:none}
      #gc-files .gc-file:hover,#gc-files .gc-file.open{border-color:var(--ph-dim);background:rgba(var(--ph-rgb),.055);color:var(--ph-bright)}#gc-files .gc-file .tc-glyph{color:var(--ph-dim)}#gc-files .gc-file span:last-child{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #gc-preview{padding:0 12px 8px;border-top:1px solid var(--ph-faint)}#gc-preview:empty{display:none}#gc-preview .gc-preview-head{display:flex;align-items:center;flex-wrap:wrap;gap:4px 10px;white-space:normal}#gc-preview .gc-preview-head h4{flex:1 1 auto;min-width:0}#gc-preview h4{margin:6px 0 2px;font-size:var(--sn-type-meta,14px);letter-spacing:1px;text-transform:uppercase;color:var(--ph)}#gc-preview small{color:var(--ph-dim);font-size:var(--sn-type-meta,14px);margin-right:10px}
      #gc-preview{overflow-wrap:anywhere}#gc-preview .gc-doc .body{white-space:pre-wrap}#gc-preview .gc-doc .body:has(.md-p,.md-h,.md-list){white-space:normal}#gc-preview a{color:var(--ph);font-size:var(--sn-type-meta,14px);letter-spacing:1px}#gc-preview .gc-message{margin-top:6px}
      #gc-states{padding:0 12px 4px}#gc-states:empty{display:none}
      .gc-state{display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;margin:4px 0 2px;padding:6px 11px;border-left:2px solid var(--ph);border-radius:0 4px 4px 0;background:linear-gradient(180deg,var(--ph-faint),rgba(0,0,0,.25));font-size:15px;letter-spacing:.5px;color:var(--ph-bright)}
      .gc-state .gc-dot{flex:0 0 auto;color:var(--ph);text-shadow:0 0 6px var(--ph-glow);animation:1s steps(1) infinite comms-blink}.gc-state .gc-verb{letter-spacing:1.5px;text-transform:uppercase}.gc-state .gc-what{color:var(--text);font-size:14px;min-width:0;overflow:hidden;text-overflow:ellipsis;overflow-wrap:anywhere}
      .gc-state.hold{border-left-color:var(--gold);background:linear-gradient(180deg,color-mix(in srgb,var(--gold) 14%,transparent),rgba(0,0,0,.25))}.gc-state.hold .gc-dot,.gc-state.hold .gc-verb{color:var(--gold);animation:none;text-shadow:none}
      .gc-state.bad{border-left-color:var(--bad)}.gc-state.bad .gc-dot,.gc-state.bad .gc-verb{color:var(--bad);animation:none;text-shadow:none}
      .gc-state .gc-inspect summary{cursor:pointer;list-style:none;text-wrap:pretty}.gc-state .gc-inspect summary::-webkit-details-marker{display:none}.gc-state .gc-inspect summary::before{content:'▸ '}.gc-state .gc-inspect[open] summary::before{content:'▾ '}#gc-states .gc-state .gc-what.gc-asks{flex:1 1 auto;font-size:var(--sn-type-control,16px)!important;line-height:1.4;color:var(--ph-bright);overflow:visible;overflow-wrap:anywhere;white-space:normal;text-wrap:pretty}.gc-state .gc-ok-row{flex:1 0 100%;display:flex;flex-wrap:wrap;gap:8px;margin:4px 0 2px}.gc-state .gc-inspect pre{max-height:240px;overflow:auto;margin:4px 0;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text;font-family:inherit}.gc-state .gc-ok{min-width:8em;min-height:36px;padding:6px 14px;font:inherit;font-size:var(--sn-type-control,16px);line-height:1.2;letter-spacing:.2px;color:var(--ph-bright);border:1px solid var(--beat-edge);border-radius:5px;background:rgba(var(--ph-rgb),.04);box-shadow:inset 0 1px 0 var(--beat-light);text-shadow:none;cursor:pointer}.gc-state .gc-ok.lit{border-color:rgba(var(--gold-rgb),.55);background:linear-gradient(140deg,rgba(var(--gold-rgb),.15),rgba(var(--ph-rgb),.04))}.gc-state .gc-ok.deny{color:var(--bad);border-color:color-mix(in srgb,var(--bad) 35%,transparent);background:color-mix(in srgb,var(--bad) 5%,transparent)}.gc-state .gc-ok:hover:not(:disabled){background:var(--beat-hover)}.gc-state .gc-ok:disabled{opacity:.55;cursor:default}.gc-state .gc-ok:focus-visible{outline:2px solid var(--ph);outline-offset:2px}#gc-states .gc-state .gc-approval:not(.gc-inspect){font-size:var(--sn-type-control,16px)!important;color:var(--ph-bright);opacity:1}#gc-states .gc-state .gc-inspect :is(summary,pre){font-size:var(--sn-type-control,16px)!important;line-height:1.45}.gc-state .gc-approval{flex:1 0 100%;font-size:14px;line-height:1.45;color:var(--text);opacity:.9;overflow-wrap:anywhere}.gc-state .bb{margin-left:auto!important;font-size:15px!important;min-height:34px!important;padding:0 14px!important}.gc-state .bb+.bb{margin-left:0!important}
      #gc-questions:empty{display:none}#gc-questions{padding:2px 12px 6px}.gc-question{margin:6px 0;padding:13px 15px;border:1px solid rgba(var(--ph-rgb),.2);border-left:2px solid var(--gc-c,rgba(var(--gold-rgb),.62));border-radius:5px;background:var(--cg-card,var(--beat-face));box-shadow:none;color:var(--text);text-shadow:none;overflow-wrap:anywhere;font-variant-ligatures:none}.gc-question .gc-q-who{font-size:var(--sn-type-meta,14px);line-height:1.3;letter-spacing:1.2px;text-transform:uppercase;color:var(--gc-c,var(--gold))}.gc-question .gc-q-cue{color:var(--text);opacity:.85}.gc-question .gc-q-more>summary{list-style:none}.gc-question .gc-q-more>summary::-webkit-details-marker{display:none}.gc-question .gc-q-more>summary::before{content:'▸ '}.gc-question .gc-q-more[open]>summary::before{content:'▾ '}.gc-question .gc-q-hint,.gc-question .gc-q-more>summary{text-wrap:pretty}.gc-question .gc-q-text{margin:6px 0 2px;font-size:var(--sn-type-prose,18px);line-height:1.45;color:var(--ph-bright);white-space:pre-wrap;display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:3;overflow:hidden}.gc-question.whole .gc-q-text{display:block;-webkit-line-clamp:unset;max-height:calc(1.45em * 7);overflow-y:auto}.gc-question .gc-q-whole{display:block;margin:2px 0 0;padding:3px 0;font:inherit;font-size:var(--sn-type-meta,14px);letter-spacing:.3px;color:var(--ph);background:none;border:0;box-shadow:none;text-shadow:none;cursor:pointer}.gc-question .gc-q-whole[hidden]{display:none}.gc-question .gc-q-whole:focus-visible{outline:2px solid var(--ph);outline-offset:2px}.gc-question-choices{display:flex;flex-direction:column;align-items:stretch;gap:6px;margin:10px 0}.gc-question .gc-q-choice{min-height:36px;width:100%;padding:6px 14px;font:inherit;font-size:var(--sn-type-control,16px);line-height:1.25;letter-spacing:.2px;text-align:left;white-space:normal;color:var(--ph-bright);border:1px solid var(--beat-edge);border-radius:5px;background:rgba(var(--ph-rgb),.04);box-shadow:inset 0 1px 0 var(--beat-light);text-shadow:none;cursor:pointer}.gc-question .gc-q-choice.lit{border-color:rgba(var(--gold-rgb),.55);background:linear-gradient(140deg,rgba(var(--gold-rgb),.15),rgba(var(--ph-rgb),.04))}.gc-question .gc-q-choice:hover:not(:disabled){background:var(--beat-hover);border-color:var(--ph-dim)}.gc-question .gc-q-choice[aria-pressed=true],.gc-question .gc-q-choice.chosen{border-color:var(--ph-bright);background:linear-gradient(140deg,rgba(var(--gold-rgb),.32),rgba(var(--ph-rgb),.08))}.gc-question .gc-q-choice:disabled{cursor:default;opacity:.55}.gc-question .gc-q-choice.chosen:disabled{opacity:1}.gc-question .gc-q-choice:focus-visible{outline:2px solid var(--ph);outline-offset:3px}.gc-question .gc-q-hint{font-size:var(--sn-type-meta,14px);line-height:1.4;color:var(--text);opacity:.85}.gc-question .gc-q-folds{display:flex;flex-wrap:wrap;gap:2px 22px;margin-top:6px}.gc-question .gc-q-folds>details[open]{flex-basis:100%}.gc-question .gc-q-more>summary{cursor:pointer;padding:3px 0;font-size:var(--sn-type-meta,14px);letter-spacing:.3px;color:var(--ph)}.gc-question .gc-q-more>summary:focus-visible{outline:2px solid var(--ph);outline-offset:2px}.gc-question .gc-q-more>p{margin:6px 0 2px;font-size:var(--sn-type-control,16px);line-height:1.5;color:var(--text);white-space:pre-wrap}.gc-question .gc-q-more>p.gc-q-draft{padding:10px 12px;border:1px solid var(--beat-edge);border-radius:5px;background:rgba(0,0,0,.2)}.gc-message .gc-asked{margin:0 0 4px;font-size:var(--sn-type-meta,14px);line-height:1.4;color:var(--text);opacity:.8;font-variant-ligatures:none}.gc-transfer{color:var(--ph-dim);font-size:var(--sn-type-meta,14px);padding:2px 0 5px 14px;flex:0 0 auto}
      #gc-notice:empty{display:none}#gc-notice{flex:0 0 auto;padding:4px 12px;font-size:var(--sn-type-meta,14px);color:var(--gold);overflow-wrap:anywhere}
      /* the picker IS its window's height: the two lists share it and scroll on their own, the how-to line and the footer stay
         in the flow under them (min-height:100% let it grow past the window, and the sticky footer then sat over the how-to
         line, which showed through its 95%-alpha panel — walk 10-14 #9). The ADD list keeps a floor of two agents and the
         members list gives way first, to one; below both floors the window body scrolls, the how-to line and footer still in
         the flow (review 10-14: at min-height:0 a 5-member group showed no agent to add on a window 80px shorter). The floors
         count in rows: the 38px portrait + its padding + its 1px rule (8px here, 11px in glass-comms.css), plus the list's 1px frame. */
      .gc-picker{--gc-row-h:55px;--gc-head-h:22px;container-type:inline-size;min-width:0;height:100%;box-sizing:border-box;display:flex;flex-direction:column;gap:10px}
      #gc-picker [hidden]{display:none!important}
      #gc-picker>.gc-search{flex:0 0 auto;display:block;width:100%;box-sizing:border-box;margin:0;min-height:36px;padding:6px 12px;border:1px solid var(--ph-faint);border-radius:9px;font:inherit;color:var(--ph-bright);background:rgba(0,0,0,.18)}
      .gc-sect{display:flex;flex-direction:column;min-width:0;min-height:0}.gc-sect.in{flex:0 1 auto;min-height:calc(var(--gc-head-h) + var(--gc-row-h) + 2px)}.gc-sect.out{flex:1 1 0;min-height:calc(var(--gc-head-h) + 2 * var(--gc-row-h) + 2px)}
      body.glass-demo .gc-picker{--gc-row-h:61px}
      .gc-sect-h{flex:0 0 auto;display:flex;align-items:baseline;gap:8px;margin:0 0 4px;font-size:var(--sn-type-meta,14px);line-height:18px;letter-spacing:1.5px;text-transform:uppercase;color:var(--ph)}.gc-sect-h b{font-weight:normal;color:var(--ph-bright)}
      .gc-sect-list{display:flex;flex-direction:column;flex:1 1 auto;min-height:0;overflow:auto;border:1px solid var(--ph-faint);border-radius:8px;background:rgba(0,0,0,.18);scrollbar-color:var(--ph-dim) transparent}
      .gc-sect.in:not(.solo) .gc-sect-list{flex:0 1 auto;max-height:min(30vh,calc(3 * var(--gc-row-h) + 2px))}
      .gc-sect.in.solo{flex:1 1 auto}.gc-sect.out:has(.gc-empty:not(:empty)){flex:0 0 auto;min-height:0}
      .gc-row{display:flex;flex:none;align-items:center;gap:8px;padding:8px 10px;border-bottom:1px solid var(--ph-faint);min-width:0}
      .gc-row .gc-pic{flex:0 0 auto;display:flex;line-height:0}.gc-row .gc-av{border-radius:7px;background:rgba(0,0,0,.34)}
      .gc-row .gc-nm{flex:1 1 auto;min-width:0;color:var(--ph-bright);font-size:var(--sn-type-control,16px);line-height:1.15;letter-spacing:1px;text-transform:uppercase;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
      #gc-picker .bb{flex:0 0 auto;min-width:64px;min-height:36px;padding:5px 10px;border-radius:8px;font-size:var(--sn-type-control,16px);text-align:center;letter-spacing:.5px;white-space:nowrap}
      #gc-picker .gc-row .danger{color:var(--text)}#gc-picker .gc-row .danger:is(:hover,:focus-visible):not(:disabled){color:var(--bad)}
      .gc-row .bb[disabled]{opacity:.45;cursor:default}
      .gc-row .gc-lead{flex:0 0 auto;font-size:var(--sn-type-meta,14px);letter-spacing:1px;text-transform:uppercase;color:var(--gold)}
      /* Keep names and portraits visible when the two actions need their own line. */
      @container (max-width:350px){
        #gc-picker .gc-sect.in:has(.gc-set-lead){--gc-row-h:88px}
        #gc-picker .gc-row.in:has(.gc-set-lead){display:grid;grid-template-columns:32px minmax(0,1fr) minmax(0,1fr);gap:6px}
        #gc-picker .gc-row.in:has(.gc-set-lead) .gc-pic{grid-row:1 / 3}
        #gc-picker .gc-row.in:has(.gc-set-lead) .gc-nm{grid-column:2 / -1}
        #gc-picker .gc-row.in .bb{min-width:0;padding-inline:4px}
      }
      .gc-empty{padding:10px;font-size:var(--sn-type-meta,14px);line-height:1.4;color:var(--ph-dim)}.gc-empty:empty{display:none}.gc-empty a{color:var(--ph);cursor:pointer}
      .gc-hint{flex:0 0 auto;margin:auto 0 0;font-size:var(--sn-type-meta,14px);line-height:1.4;color:var(--text);text-wrap:pretty}.gc-hint b{font-weight:normal;color:var(--ph-bright)}
      .gc-picker>[role=alert]{flex:0 0 auto;margin:0;color:var(--bad);font-size:var(--sn-type-meta,14px)}.gc-picker>[role=alert]:empty{display:none}
      .gc-picker-footer{flex:0 0 auto;display:flex;align-items:center;gap:8px;padding:10px 0 0;border-top:1px solid var(--ph-faint)}.gc-picker-footer .gc-delta{flex:1 1 auto;min-width:0;overflow-wrap:anywhere;font-size:var(--sn-type-meta,14px);letter-spacing:.5px;color:var(--text)}
      .gc-picker-footer .gc-delta.ok{color:var(--ph)}.gc-picker-footer .bb.primary{color:var(--ph-bright);border-color:var(--ph-dim)}
    `; document.head.append(css);
    discover().catch(e => { notice = e.message || String(e); });   // quiet: nobody asked yet (and the website embed has no sidecar)
    watch();
  }
  /* A group you are not looking at still owes you its news: replies land, questions wait, approvals expire in 5 minutes.
     Every few seconds (never while the window is hidden) the station-wide list says what each group is doing, and the
     rail reads it: unread activity, "Reply needed", "Approval needed", working. All of it is backend state. */
  const states = new Map();
  const WATCH_READ_MS = 15000;   // the watch's list read gives up here, like every other polled read (api() above)
  let watching = false, watchTimer = 0;
  function stateOf(id) {
    if (group && group.id === id && active?.id === id) {
      const t = group.turns || [];
      return { approvals: t.filter(x => x.state === 'waiting for approval').length, questions: (group.questions || []).filter(q => q.state === 'pending').length,
        busy: !group.paused && t.some(x => x.state === 'queued' || ['connecting', 'running', 'waiting for approval', 'waiting for answer', 'stopping'].includes(x.state)), paused: !!group.paused };
    }
    return states.get(id) || null;
  }
  function attentionIds() { return [...states.keys()].filter(id => { const st = stateOf(id); return st && (st.approvals || st.questions); }); }
  function watch() {
    if (watching) return; watching = true;
    /* idle CPU piece 3 (2026-10-20): through PollGate the watch keeps its 4 s beat on screen and slows to a 30 s floor while
       the Commander is away, instead of stopping on document.hidden (a webview that reports hidden while on screen got no
       group list at all). Without PollGate (node tests) it is the old hidden-gated 4 s chain. */
    const gate = typeof PollGate !== 'undefined' && PollGate.every;
    const tick = async () => {
      try {
        if (gate || typeof document === 'undefined' || !document.hidden) {
          const result = await api(null, '', { deadlineMs: WATCH_READ_MS }); roster = result.roster || roster;
          let changed = false;
          for (const g of result.groups || []) {
            const next = { approvals: g.approvals || 0, questions: g.questions || 0, busy: !!g.busy && !g.paused, paused: !!g.paused };
            if (JSON.stringify(states.get(g.id) || null) !== JSON.stringify(next)) { states.set(g.id, next); changed = true; }
            const known = Workstreams.get(g.id), was = membersById.get(g.id);
            if (!known) { if (Workstreams.isDeleted && Workstreams.isDeleted(g.id)) continue; if (adopt(g)) changed = true; }   // a session you deleted stays deleted
            else if (!was || was.join('\n') !== (g.members || []).join('\n') || known.title !== g.title) { adopt(g); changed = true; }
            const ws = Workstreams.get(g.id);
            if (ws && g.id !== active?.id && newsAt(g) > (ws.lastActiveAt || 0)) { ws.lastActiveAt = newsAt(g); changed = true; }
          }
          if (changed) save();
        }
      } catch (_) { /* the open group's own poll reports errors; the watch stays quiet and retries */ }
      if (!gate) { clearTimeout(watchTimer); watchTimer = setTimeout(tick, 4000); }
    };
    // gap (fix round 5): the watch was a chain — setTimeout(tick, 4000) re-armed after the read — so a read that takes 4 s
    // or more is still followed by 4 s of rest; on the bare grid a slow sidecar was asked again the moment it answered
    const loop = gate ? PollGate.every(tick, { ms: 4000, immediate: false, gap: true }) : null;
    if (!loop) watchTimer = setTimeout(tick, 4000);
    // back from a minimize: look now, not up to 4 s later
    if (typeof document !== 'undefined' && document.addEventListener) document.addEventListener('visibilitychange', () => { if (!document.hidden) { if (loop) loop.runNow(); else { clearTimeout(watchTimer); tick(); } } });
  }
  async function discover() {
    const result = await api(); roster = result.roster;
    for (const g of result.groups) adopt(g);
    save();
  }
  // the message box says who hears it: everyone in the group, or — while a question waits — whom the reply answers
  function setGroupPlaceholder(route = addresses($('chat-input')?.value)) {
    const box = $('chat-input'); if (!box || active?.conversationMode !== 'group') return;
    const waiting = group && group.id === active.id ? (group.questions || []).find(q => q.state === 'pending') : null;
    const answering = waiting && !route.addressed && (!route.recipients.length || route.recipients.includes(waiting.agentId)) &&
      !(typeof Composer !== 'undefined' && Composer.hasAttachments?.(active.id));
    box.placeholder = answering ? 'Answer ' + name(waiting.agentId) + ' · @name messages someone else'
      : route.recipients.length ? 'Reply to ' + route.recipients.map(name).join(', ')
      : mode === 'lead' || group?.members.length === 1 ? 'Ask ' + (group?.id === active.id && group.leadId ? name(group.leadId) : 'the lead') + ' or @name'
      : mode === 'discussion' ? 'Ask everyone in order or @name' : 'Get separate answers or @name';
  }
  // the strip never ends on a half-drawn line: while more is below, its last rows fade out
  function trayEdge(sc) { if (sc && sc.classList) sc.classList.toggle('more-below', sc.scrollTop + sc.clientHeight < sc.scrollHeight - 2); }
  function bind(ws) {
    init(); settleStaleJoins(); if (!root) return;
    const enabled = !!ws && ws.conversationMode === 'group';
    $('gc-header').hidden = !enabled;
    $('comms-idbar').classList.toggle('gc-group', enabled);
    $('comms-idbar').hidden = false;
    if ($('chat-log')) $('chat-log').style.display = enabled ? 'none' : '';   // (what waits above the box is shown in a group too)
    $('chat-inputrow').style.display = '';
    root.hidden = !enabled;
    // the message box says who hears it: in a group, everyone (the lead answers an un-@ed message)
    const input = $('chat-input');
    if (input && enabled) { input.placeholder = 'Message the group · @ picks one agent'; if (active?.id === ws?.id) setGroupPlaceholder(); }   // any other chat's hint: chat.js boxHint
    if (active?.id === ws?.id) return;
    closeAudience();
    $('gc-members')._gcSig = null;
    $('gc-members').replaceChildren();
    const files = $('gc-files');
    files.replaceChildren();
    files.parentElement.hidden = true;
    // the ADD AGENTS window edits ONE session: leaving it for another closes the window (it would edit the wrong chat)
    if (pickerFor && pickerFor !== ws?.id && $('gc-picker') && typeof StationUI !== 'undefined') StationUI.closeTerm('group-agents');
    if (openedFileUrl) { URL.revokeObjectURL(openedFileUrl); openedFileUrl = null; openedFile = null; $('gc-preview').replaceChildren(); }
    // …and the previous group's inline shared images: the log is emptied below, so nothing shows these URLs any more
    // (a read that failed made no URL, so there is nothing to release for it — it already showed as not found)
    for (const p of sharedBlobs.values()) p.then(u => URL.revokeObjectURL(u), () => {});
    sharedBlobs.clear();
    // whom the unsent words were for stays with them (12-23): back in the group, a line written to FINN went to everyone
    if (active) aims.set(active.id, { replyTo, selected });
    active = ws; group = null; ({ replyTo, selected } = aims.get(ws?.id) || { replyTo: null, selected: [] }); lastPaint = ''; generation++;
    clearTimeout(timer); $('gc-log').replaceChildren(); $('gc-states').replaceChildren(); $('gc-questions').replaceChildren(); notice = ''; $('gc-notice').textContent = ''; closeMentions(); recipientLabel();
    $('gc-log')._resetView?.(enabled ? ws.id : null);
    if (enabled) { $('gc-log').append(h('p', { class: 'gc-empty', role: 'status' }, 'Loading this chat…')); poll(generation); }   // the first paint takes it away; a slow read was a blank panel
  }
  /* THE OPEN GROUP'S POLL ASKS "SINCE", AND SLOWS ONLY WHILE NOBODY IS LOOKING (idle CPU piece 3, 2026-10-20). It
     re-downloaded the whole group every 0.9 s forever, stringified it to decide whether to paint, and every change (each
     streamed draft too) remapped every message into the workstream. A read now sends the stamp of the group on screen
     (since): an unchanged group answers { unchanged: true } (sidecar group-sessions.js, without building the group) and
     nothing is parsed, painted or adopted. A group set from a POST answer carries no stamp, so the next read is a full one;
     an older sidecar sends no stamp at all and every read is full, as before.
     ON SCREEN THE READ CADENCE IS TRUNK'S 0.9 s, ALWAYS (fix round 3): an unchanged since-read costs next to nothing, so
     there is no reason to ask an idle group less often — and slowing it delayed the first sign of a turn another member
     started by up to 3 s. Only while the Commander is away (PollGate) is a read due every 30 s, with one at once on return.
     When a read is due is measured on the monotonic clock (performance.now when present): on Date.now a backward wall-clock
     step (a w32time correction after resume) skipped every read, a live turn's too, until the wall clock caught up.
     A READ THAT NEVER ANSWERS ENDS (fix round 4): each has OPEN_READ_MS, like the station-wide watch. Past it the read is
     simply asked again on the 0.9 s beat and nothing is put on screen — the transcript claims nothing about a read that
     did not answer, and a notice would outlive the next read that does. */
  const POLL_BEAT_MS = 900, OPEN_READ_MS = 15000;
  const monoNow = (typeof performance !== 'undefined' && performance && typeof performance.now === 'function') ? () => performance.now() : () => Date.now();
  let polled = { gen: -1, at: 0 }, pollingGen = -1, goneGen = -1;
  const pollDue = () => (typeof PollGate !== 'undefined' && PollGate.away && PollGate.away() ? PollGate.AWAY_MS || 30000 : POLL_BEAT_MS);
  async function poll(gen) {
    if (gen !== generation || pollingGen === gen) return;
    if (polled.gen === gen && monoNow() - polled.at < pollDue()) {   // not due: keep the beat, skip the read
      if (active?.conversationMode === 'group') timer = setTimeout(() => poll(gen), POLL_BEAT_MS);
      return;
    }
    pollingGen = gen; polled = { gen, at: monoNow() };
    try {
      const id = active.id, since = group && group.id === id && typeof group.stamp === 'string' ? group.stamp : '';
      const result = await api(null, '?id=' + encodeURIComponent(id) + (since ? '&since=' + encodeURIComponent(since) : ''), { deadlineMs: OPEN_READ_MS });
      if (gen !== generation) return;
      if (!result?.unchanged && !(group && result.revision < group.revision)) { group = result; paint(); }   // unchanged: the group on screen is current
    } catch (e) {
      if (e && e.name === 'TimeoutError') { /* past its deadline: asked again on the next beat, below; nothing on screen */ }
      else if (gen === generation) showError(/not found/i.test(e.message || '') ? new Error('This group no longer exists on this station. Delete it from the session list.') : e);
      if (/not found/i.test(e.message || '')) { goneGen = gen; if (gen === generation) $('gc-log').querySelector('.gc-empty')?.remove(); return; }   // never poll a gone group every 900 ms forever
    } finally { if (pollingGen === gen) pollingGen = -1; }
    if (gen === generation && active?.conversationMode === 'group') timer = setTimeout(() => poll(gen), POLL_BEAT_MS);
  }
  // back on screen: read the open group now, not on its next due beat
  if (typeof PollGate !== 'undefined' && PollGate.onWake) PollGate.onWake(() => {
    if (!root || active?.conversationMode !== 'group' || goneGen === generation || pollingGen === generation) return;
    clearTimeout(timer); polled = { gen: -1, at: 0 }; poll(generation);
  });
  /* A REPLY'S FLOW (rc walk 2026-10-14). The group transcript glued the lead's streamed sentences together ("Let me configure
     it:The steps are locked.") and showed none of its tool calls. A reply that made visible calls carries its flow from the
     host (sidecar group-sessions.js: the prose as it streamed + each call's offset into it); it is drawn the way the
     one-on-one chat draws a run — said → did → said — with the same chips (Chat.toolRailOf). `clean` is the finished
     message's marker rule; a still-streaming draft (`live`) never shows a choice marker, complete or half-typed. */
  function renderFlow(body, text, steps, files, clean, live) {
    // a streaming draft re-renders on every token or poll: a chip the Commander opened stays open (keyed by its call id)
    const opened = new Set(Array.from(body.querySelectorAll('.tool-chip.open')).map(c => c.dataset && c.dataset.callId).filter(Boolean));
    // …and so does a folded rail they opened (keyed by its first call's id: Chat.toolRailOf folds a burst to one line)
    const firstCall = r => { const c = r.querySelector('.tool-chip'); return c && c.dataset ? c.dataset.callId : ''; };
    const openRails = new Set(Array.from(body.querySelectorAll('.tool-rail.open')).map(firstCall).filter(Boolean));
    body.replaceChildren();
    const src = String(text == null ? '' : text);
    const list = (Array.isArray(steps) ? steps : []).slice().sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0));
    const shownOf = s => (live && typeof Fork !== 'undefined' && Fork.liveText) ? Fork.liveText(s) : clean ? clean(s) : s;
    const prose = s => {
      const shown = String(shownOf(s) || '').trim();
      if (!shown) return;
      const seg = h('div', { class: 'gc-seg' });
      if (typeof Chat !== 'undefined' && Chat.renderProse) Chat.renderProse(seg, shown, { files }); else seg.textContent = shown;
      body.append(seg);
    };
    const offset = s => Math.max(0, Math.min(src.length, Number(s && s.at) || 0));
    let from = 0, i = 0;
    while (i < list.length) {
      const at = Math.max(from, offset(list[i])), batch = [];
      while (i < list.length && Math.max(from, offset(list[i])) === at) batch.push(list[i++]);
      prose(src.slice(from, at));
      if (typeof Chat !== 'undefined' && Chat.toolRailOf) body.append(Chat.toolRailOf(batch));
      from = at;
    }
    prose(src.slice(from));
    if (opened.size) for (const c of Array.from(body.querySelectorAll('.tool-chip'))) {
      if (!(c.dataset && opened.has(c.dataset.callId))) continue;
      c.classList.add('open');
      const head = c.querySelector('.tc-head'); if (head) head.setAttribute('aria-expanded', 'true');
    }
    if (openRails.size) for (const r of Array.from(body.querySelectorAll('.tool-rail'))) {
      if (!openRails.has(firstCall(r))) continue;
      r.classList.add('open');
      const sum = r.querySelector('.tr-sum'); if (sum) sum.setAttribute('aria-expanded', 'true');
    }
  }
  // the turn's REAL recorded time (never the current clock for a message that carries none)
  function stampOf(at) { const d = new Date(at); return at && !isNaN(d.getTime()) ? d : null; }
  const clockLabel = d => typeof Chat !== 'undefined' && Chat.clockLabel ? Chat.clockLabel(d) : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const breakLabel = d => typeof Chat !== 'undefined' && Chat.breakLabel ? Chat.breakLabel(d) : d.toDateString();
  const folderName = root => String(root || '').split(/[\\/]/).filter(Boolean).pop() || String(root || '');
  // Membership already lives on the COMMS rail. Only a project needs a transcript notice.
  function masthead(g) {
    const d = h('div', { class: 'cmsg broadcast gc-masthead', role: 'note' }), stack = h('span', { class: 'bc-stack' });
    const folder = g.projectRoot || active?.projectRoot || g.projectGone?.root;
    if (folder) stack.append(h('span', { id: 'gc-project', class: 'bc-line', 'data-tip': folder },
      'Project · ' + folderName(folder) + (g.projectGone ? (g.projectGone.why === 'removed' ? ' · removed from PROJECTS' : ' · folder is gone') + ', this group works without it' : g.projectRoot ? '' : ' · applies on next send')));
    d.append(stack);
    return d;
  }
  // the oldest messages of a long chat did not fit into its group: how many, and where they are
  function earlierLine(g) {
    const n = g.earlier.count, chat = Workstreams.get(g.earlier.chatId), one = n === 1;
    return n.toLocaleString() + ' earlier message' + (one ? ' is' : 's are') + ' not in this group. ' + (chat ? (one ? 'It is' : 'They are') + ' in “' + Workstreams.titleOf(chat) + '”, the chat it was made from.' : 'The chat it was made from is no longer in your list.');
  }
  function paint() {
    if (!group || group.id !== active?.id) return;
    // the station's stamp names exactly what this group shows (idle CPU piece 3); a stampless group (a POST answer, an older
    // sidecar) is compared whole, as before
    const signature = typeof group.stamp === 'string' && group.stamp ? 'stamp:' + group.stamp : JSON.stringify(group);
    if (lastPaint === signature) return; lastPaint = signature;
    const priorRevision = active.groupRevision;
    // messages, turns, title, lead and members are committed state: they only move with the revision (a streamed draft
    // never touches them), so the workstream is re-adopted only when it moved — or the first time this page sees the group
    if (priorRevision !== group.revision || !membersById.has(group.id)) adopt(group);
    if (priorRevision !== group.revision) { active.groupRevision = group.revision; save(); }
    participantsHeader($('gc-members'), group.members, !!group.paused, group.leadId);
    if (pickerFor === group.id && pickerRepaint) pickerRepaint(group);
    const log = $('gc-log'), anchor = readerPosition(log);
    /* RECONCILE, never rebuild. Every node is keyed and kept while its content is unchanged, so text you selected in an
       older message survives the 900 ms poll while an agent streams (replaceChildren used to wipe it every tick). */
    const previous = new Map([...log.children].filter(n => n._gcKey).map(n => [n._gcKey, n]));
    const nodes = [];
    const keep = (key, sig, build) => { let n = previous.get(key); if (!n || n._gcSig !== sig) { n = build(); n._gcKey = key; n._gcSig = sig; } nodes.push(n); return n; };
    if (group.projectRoot || active.projectRoot || group.projectGone?.root) {
      keep('masthead', JSON.stringify([group.projectRoot, active.projectRoot, group.projectGone]), () => masthead(group));
    }
    if (group.earlier) {
      const line = earlierLine(group);
      keep('earlier', line, () => { const d = h('div', { class: 'cmsg broadcast gc-masthead', role: 'note' }), stack = h('span', { class: 'bc-stack' }); stack.append(h('span', { class: 'bc-line' }, line)); d.append(stack); return d; });
    }
    if (!group.messages.length && group.members.length > 1 && !group.turns.length) {
      keep('start', JSON.stringify(group.members), () => {
        const start = h('div', { class: 'gc-start' }), faces = h('div', { class: 'gc-faces', 'aria-hidden': 'true' });
        for (const id of group.members.slice(0, 4)) faces.append(portrait({ id }, 36, 42));
        const line = h('span');
        line.append('Use ', h('strong', {}, '@all'), ' for everyone or ', h('strong', {}, '@name'), ' for one agent.');
        start.append(faces, line);
        return start;
      });
    }
    /* Speaker on every reply. An agent's name is the reply affordance: click it and the next
       message goes to that agent (no button under every bubble). The agent's roster colour
       carries the rail and the name, so who-said-what reads at a glance across N speakers. */
    const speaker = (author, target) => {
      if (author === 'user') return h('span', { class: 'who' }, 'COMMANDER');
      const who = h('button', { type: 'button', class: 'who gc-who', 'aria-label': 'Reply to ' + name(author), onclick: () => { replyTo = target || null; selected = [author]; recipientLabel(); $('chat-input').focus(); } }, name(author).toUpperCase());
      return who;
    };
    // the direct chat's copy key, on every message: the message as it was written
    const copyKey = content => {
      const cp = h('button', { type: 'button', class: 'cmsg-copy', 'aria-label': 'Copy message', 'data-tip': 'copy message', 'data-copy-label': 'Copy message' }, '⧉');
      cp.addEventListener('click', () => {
        const done = ok => { cp.classList.add(ok ? 'copied' : 'copy-failed'); setTimeout(() => cp.classList.remove('copied', 'copy-failed'), 1400); };
        U.copyText(content).then(done);   // the one clipboard: the success mark only when the copy happened
      });
      return cp;
    };
    let prevAt = 0, prevAuthor = null, prevClock = '', folderSaid = '';
    /* A STOP WHILE AN APPROVAL WAITED retires that card here, in the one-on-one card's words (live walk 2026-10-14: the card
       just vanished): right under the reply it interrupted, or — when the turn had said nothing — where the turn ended. */
    const retiredAt = new Map();   // message id -> turns whose unanswered approval follows it
    const shown = group.messages.filter(m => String(m.content || '').trim());
    for (const t of group.turns) if (t.unansweredApproval) {
      const at = shown.find(m => m.turnId === t.id) || shown.filter(m => !t.endedAt || (Number(m.at) || 0) <= t.endedAt).at(-1) || shown.find(m => m.id === t.origin);
      if (at) retiredAt.set(at.id, (retiredAt.get(at.id) || []).concat(t));
    }
    const VERB = { queued: 'queued', held: 'ready', connecting: 'connecting…', running: 'working', 'waiting for answer': 'waiting for your answer', 'waiting for approval': 'needs approval', stopping: 'stopping', failed: 'failed', unfinished: 'did not finish', interrupted: 'interrupted', stopped: 'stopped' };
    /* A TURN THAT ENDED BADLY SAYS WHY (support report 2026-11-20: every group turn read "LARRY failed · RETRY" and nothing
       else, while the turn carried its reason — the provider's own refusal — the whole time). A failed or interrupted turn's
       reason goes through the same classifier the one-on-one chat uses (Friendly.friendlyError: "ChatGPT won't run X on
       your account — pick a different model…"); a reason it does not recognise is shown as the station recorded it, never
       swapped for a generic "try again". An unfinished turn's reason is already RunOutcome's sentence. */
    /* A reason the classifier does not know is still shown as recorded, but readable and safe (audit 11-22): a provider's
       JSON body says its own "message", not the braces around it; a key-shaped token is hidden; a path on this computer is
       cut to its file name (the row is on screen, and in screenshots people send us). */
    const plainReason = raw => {
      let s = raw;
      const m = /"message"\s*:\s*"((?:[^"\\]|\\.){4,}?)"/.exec(s), brace = s.indexOf('{');
      if (m && brace >= 0) s = s.slice(0, brace).replace(/[\s:—-]+$/, '') + (brace > 0 ? ' — ' : '') + m[1].replace(/\\(.)/g, '$1');
      return s
        .replace(/\b(?:sk|pk|rk|ghp|gho|xox[abp])[-_][A-Za-z0-9_-]{12,}/gi, '[key hidden]')
        .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[hidden]')
        .replace(/(?:[A-Za-z]:\\|\\\\|\/(?:Users|home|root|var|tmp|private|mnt|opt)\/)[^\s'"]*?([^\\/\s'"]+)(?=['"\s,;)]|$)/g, '…$1');
    };
    const endedWhy = t => {
      const raw = String(t.reason || '').trim();
      if (!raw || !['failed', 'interrupted', 'unfinished'].includes(t.state)) return '';
      if (t.state === 'unfinished') return raw.slice(0, 300);
      if (typeof Friendly === 'undefined' || !Friendly.friendlyError) return plainReason(raw).slice(0, 300);
      const v = Friendly.friendlyError(new Error(raw), null, { engineAlive: true });
      // a timeout is not the Commander's STOP: the one-on-one classifier reads "aborted due to timeout" as a user abort
      if (v && v.kind === 'user_abort' && /time(?:d)?[\s-]?out/i.test(raw)) return 'the model took too long to answer (timed out)';
      return (v && v.kind !== 'unknown' && v.userMessage ? v.userMessage : plainReason(raw)).slice(0, v && v.provider === 'antigravity' ? 600 : 300);   // an outside agent's names what RETRY may repeat: whole
    };
    /* ONE PASS OVER THE TURNS, NOT ONE PER MESSAGE (perf p5, 2026-10-20). The loop below asked every turn about every message
       (its follow-ups, the replies a pause stopped, its own turn), and every question and shared file too: O(messages × turns)
       on each paint — every 0.9 s while an agent streams. The same lookups, indexed once per paint, in the group's order. */
    const indexBy = (list, key) => { const out = new Map(); for (const x of list) { const k = x[key], had = out.get(k); if (had) had.push(x); else out.set(k, [x]); } return out; };
    const firstOf = (index, k) => { const had = index.get(k); return had ? had[0] : undefined; };
    const turnsById = indexBy(group.turns, 'id'), turnsByOrigin = indexBy(group.turns, 'origin'), turnsByParent = indexBy(group.turns, 'parent');
    const retriedIds = new Set(group.turns.map(t => t.retryOf));
    const latestOrigin = group.turns.at(-1)?.origin;
    const needsRetry = t => ['failed', 'unfinished', 'interrupted'].includes(t.state) && !retriedIds.has(t.id);
    // Older rounds keep their own recovery key with the request. The tray is only for active work
    // and the latest round. All participants in one round share an origin regardless of completion order.
    const retryKey = t => {
      const id = group.id, key = button('RETRY', async () => {
        if (key.disabled || active?.id !== id) return;
        key.disabled = true;
        try { await action('retry', { turnId: t.id }); } finally { key.disabled = false; }
      });
      key.setAttribute('aria-label', 'Retry ' + (t.summary ? 'comparison by ' : 'reply from ') + name(t.agentId));
      return key;
    };
    const groupQs = group.questions || [], askingTurnIds = new Set(groupQs.map(q => q.turnId)), questionsById = indexBy(groupQs, 'id');
    const filesById = indexBy(group.artifacts || [], 'id');
    const turnOf = id => (id ? firstOf(turnsById, id) : null);
    for (const m of group.messages) {
      // brief.ask's fallback marker belongs to the durable question card, not a chat bubble. A marker no card claimed
      // (a FORK, or a TASK_QUESTION the host never registered) reads as its question and options — never machine syntax.
      const asks = askingTurnIds.has(m.turnId);
      const content = (typeof Fork === 'undefined' || m.author === 'user') ? m.content : asks ? Fork.stripMarkers(m.content) : Fork.readable(m.content);
      if (!content) continue;
      const attachments = (m.artifactIds || []).map(id => firstOf(filesById, id)).filter(Boolean);
      // TIME BREAKS, the direct chat's rule: the first stamped turn, a new day, or 30 minutes of quiet
      const at = stampOf(m.at), clock = at ? clockLabel(at) : '';
      if (at) {
        if (!prevAt || new Date(prevAt).toDateString() !== at.toDateString() || at.getTime() - prevAt >= 30 * 60000) {
          const label = breakLabel(at);
          keep('tb:' + m.id, label, () => { const tb = h('div', { class: 'cmsg-timebreak', role: 'separator' }); tb.append(h('span', { class: 'tb-when' }, label)); return tb; });
          prevAuthor = null;
        }
        prevAt = at.getTime();
      }
      const askedQ = m.questionId ? firstOf(questionsById, m.questionId) : null;
      if (turnOf(m.turnId)?.summary) {
        keep('comparison:' + m.id, 'summary', () => h('div', { class: 'gc-comparison', role: 'heading', 'aria-level': '3' }, 'Lead comparison'));
        prevAuthor = null;
      }
      // a reply the Commander STOPPED says so; any other unfinished one stays "partial" (failed, cut off)
      const endedTurn = m.partial ? turnOf(m.turnId) : null;
      const unfinished = endedTurn && endedTurn.state === 'stopped' && /^stopped by you$/i.test(String(endedTurn.reason || '')) ? 'stopped by you · work did not complete' : 'partial · work did not complete';
      const delivery = m.author !== 'user' && turnOf(m.turnId);
      const omitted = delivery && [
        delivery.imagesOmitted && 'The model received a request without its images.',
        delivery.imagesOverBudget && 'Image skipped · attachment size limit reached.',
        delivery.attachmentsMissing && 'Attachment unavailable.'
      ].filter(Boolean).join(' ');
      const rowKey = JSON.stringify([m, content, attachments, group.members, name(m.author), colorOf(m.author), clock, askedQ && askedQ.question, m.partial && unfinished, omitted]);
      const row = keep('m:' + m.id, rowKey, () => {
        const row = h('article', { class: 'gc-message cmsg' + (m.author === 'user' ? ' user' : ' agent'), 'data-message-id': m.id });
        const body = h('div', { class: 'body' });
        if (m.author !== 'user' && m.flow && Array.isArray(m.flow.steps) && m.flow.steps.length && typeof Chat !== 'undefined' && Chat.toolRailOf)
          renderFlow(body, m.flow.text, m.flow.steps, fileRefs(group.id, m.author, m.id, m.projectRoot), s => (typeof Fork === 'undefined' ? s : asks ? Fork.stripMarkers(s) : Fork.readable(s)), false);
        else if (typeof Chat !== 'undefined' && Chat.renderProse) Chat.renderProse(body, content, { files: fileRefs(group.id, m.author, m.id, m.projectRoot) }); else body.textContent = content;
        const color = colorOf(m.author); if (color) { row.style.setProperty('--gc-c', color); body.style.setProperty('--rail', color); }
        const who = group.members.includes(m.author) ? speaker(m.author, m.id) : h('span', { class: 'who' }, name(m.author).toUpperCase());
        // the answer to a question keeps its question (the card leaves the strip once answered)
        const asked = askedQ ? h('div', { class: 'gc-asked' }, name(askedQ.agentId) + ' asked: ' + (String(askedQ.question || '').length > 140 ? String(askedQ.question).slice(0, 139) + '…' : String(askedQ.question || ''))) : null;
        if (at) {
          const head = h('span', { class: 'cmsg-head' }); head.append(who, h('span', { class: 'cmsg-ts' }, clock));
          row.dataset.ts = String(at.getTime()); row.append(head); if (asked) row.append(asked); row.append(body);
        } else { row.append(who); if (asked) row.append(asked); row.append(body); }
        if (omitted) row.insertBefore(h('small', { class: 'gc-image-omitted' }, omitted), body);
        if (m.partial) row.append(h('small', { class: 'gc-partial' }, unfinished));
        if (attachments.length) renderMessageAttachments(row, group.id, attachments);
        row.append(copyKey(content));
        return row;
      });
      // a same-speaker follow-up stamped the same minute reads as one message (the direct chat's rule)
      row.classList.toggle('ts-repeat', !!clock && prevAuthor === m.author && prevClock === clock);
      // the COMMS rule that drops the callsign on an agent row after an agent row assumes ONE agent; here the row
      // above may be someone else, so only a true same-speaker follow-up continues it
      row.classList.toggle('gc-cont', prevAuthor === m.author);
      prevAuthor = m.author; prevClock = clock;
      if (m.author === 'user' && m.id !== latestOrigin) {
        for (const t of turnsByOrigin.get(m.id) || []) if (needsRetry(t)) {
          const reason = endedWhy(t), label = name(t.agentId) + (t.summary ? ' · comparison ' : ' ') + VERB[t.state] + (reason ? ' — ' + reason : '');
          keep('failure:' + t.id, label, () => {
            const line = h('div', { class: 'gc-failed-turn gc-past-failure', 'data-turn-id': t.id });
            line.append(h('span', {}, label), retryKey(t));
            return line;
          });
          prevAuthor = null;
        }
      }
      for (const t of retiredAt.get(m.id) || []) {
        const ask = t.unansweredApproval;
        const phrase = typeof Chat !== 'undefined' && Chat.consentPhrase ? String(Chat.consentPhrase(ask) || '').trim() : '';
        const said = '▣ ' + name(t.agentId) + ' wants to ' + (phrase || String(ask.tool || 'take an action')) + ' ';
        keep('ra:' + t.id, said, () => {
          const card = h('div', { class: 'cmsg agent tool consent gc-retired', role: 'note' }), body = h('div', { class: 'body' });
          body.append(said, h('span', { class: 'consent-result err' }, '■ the run ended before an answer — nothing was approved'));
          card.append(body);
          return card;
        });
        prevAuthor = null;
      }
      // the project folder was gone when these replies ran (sidecar group-sessions.js projectGone): said once, under the first
      // message that found it so, and again only after a reply that had the folder
      if (m.author === 'user') {
        const ran = turnsByOrigin.get(m.id) || [], gone = ran.find(t => t.folderGone)?.folderGone || '';
        if (gone && gone !== folderSaid) {
          const at = folderName(group.projectGone?.root || group.projectRoot || active.projectRoot) || 'this project';
          const say = gone === 'removed' ? '“' + at + '” was removed from PROJECTS. This group works without its folder.' : 'The project folder “' + at + '” is no longer there. This group works without it.';
          keep('pf:' + m.id, say, () => h('div', { class: 'gc-transfer' }, say));
          prevAuthor = null;
        }
        if (gone || ran.some(t => t.state === 'completed')) folderSaid = gone;
      }
      // replies a PAUSE stopped before they ran (E-STOP, a restart, PAUSE — then a new message carried on): said under
      // the message they were for, with the one key that runs them now
      const unrun = m.author === 'user' ? (turnsByOrigin.get(m.id) || []).filter(t => t.state === 'stopped' && t.reason === 'Paused before it ran' && !retriedIds.has(t.id)) : [];
      if (unrun.length) {
        const say = unrun.map(t => name(t.agentId)).join(', ') + ' did not run · stopped by the pause';
        keep('ps:' + m.id, say, () => { const line = h('div', { class: 'gc-transfer' }, say + ' '); line.append(button('RETRY', async () => { for (const t of unrun) await action('retry', { turnId: t.id }); })); return line; });
        prevAuthor = null;
      }
      for (const next of (m.turnId ? turnsByParent.get(m.turnId) || [] : []).filter(t => !t.questionId && t.state !== 'stopped')) {
        const say = next.recoveryOf ? name(next.agentId) + ' was asked to check a handoff that did not start' : name(m.author) + ' asked ' + name(next.agentId) + ' to follow up';
        keep('tr:' + next.id, say, () => h('div', { class: 'gc-transfer' }, say));
        prevAuthor = null;
      }
    }
    for (const t of group.turns) if (t.draft || (t.draftSteps && t.draftSteps.length)) {
      // While permission is pending only the approval card can speak for the requested action.
      const steps = t.approval ? (t.draftSteps || []).filter(step => step.done) : t.draftSteps || [];
      if (!t.draft && !steps.length) continue;
      // a streaming reply keeps its row; only its flow moves (prose + the calls it made so far, like the one-on-one chat)
      const n = keep('dr:' + t.id, name(t.agentId) + colorOf(t.agentId), () => {
        const row = h('article', { class: 'gc-message cmsg agent draft' }), body = h('div', { class: 'body' }); const color = colorOf(t.agentId);
        if (color) { row.style.setProperty('--gc-c', color); body.style.setProperty('--rail', color); }
        row.append(h('span', { class: 'who' }, name(t.agentId).toUpperCase()), body); row._gcBody = body; return row;
      });
      const draftSig = JSON.stringify([t.draft || '', steps]);
      if (n._gcBody && n._gcDraftSig !== draftSig) { n._gcDraftSig = draftSig; renderFlow(n._gcBody, t.draft || '', steps, fileRefs(group.id, t.agentId, 'draft:' + t.id, t.folderGone ? undefined : group.projectRoot), null, true); }
    }
    for (let i = 0; i < nodes.length; i++) { const cur = log.children[i]; if (cur !== nodes[i]) log.insertBefore(nodes[i], cur || null); }
    while (log.children.length > nodes.length) log.lastElementChild.remove();
    /* Turn state in the same voice as the direct chat's presence card: dot · NAME · verb.
       Truthful: 'running' only once the sidecar reports it; before that the word is 'connecting'. */
    /* A QUESTION READS AT A GLANCE (Andrew 2026-10-13: "tiny cards with tiny little letters … long and not summarized"):
       who asks, the question in reading size, the answers as real keys, one plain line on how to answer. The model's
       reason and its draft are kept — each one tap away behind a labelled fold, never a wall of text under the keys.
       RECONCILED like the transcript: a card is rebuilt only when ITS question changes, so a key you are hovering,
       tabbing to or pressing while another agent streams is never swapped out from under you. */
    const questions = $('gc-questions'), qNodes = [];
    for (const q of (group.questions || []).filter(q => q.state === 'pending')) {
      const sig = JSON.stringify([q.question, q.options, q.multiSelect, q.mode, q.reason, q.sample, name(q.agentId), colorOf(q.agentId)]);
      let card = questionCards.get(q.id);
      if (!card || card._gcSig !== sig) { card = questionCard(group.id, q); card._gcSig = sig; questionCards.set(q.id, card); }
      qNodes.push(card);
    }
    for (const [qid, node] of questionCards) if (!qNodes.includes(node)) questionCards.delete(qid);
    for (const n of [...questions.children]) if (!qNodes.includes(n)) n.remove();
    let arrived = null;
    for (let i = 0; i < qNodes.length; i++) { const cur = questions.children[i]; if (cur !== qNodes[i]) { if (!qNodes[i].parentElement && !arrived) arrived = qNodes[i]; questions.insertBefore(qNodes[i], cur || null); } }
    for (const c of qNodes) syncPicks(c);
    // more waiting under the first card (a second question, an approval) is said on its who line, in the same font
    const approvalsWaiting = group.turns.filter(t => t.approval && t.state === 'waiting for approval').length;
    qNodes.forEach((c, i) => { if (c._cue) { const more = i === 0 ? qNodes.length - 1 + approvalsWaiting : 0; c._cue.textContent = more ? ' · ' + more + ' more waiting below' : ''; } });
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(() => {
      for (const c of qNodes) if (c._fit) c._fit();
      // a question that just arrived shows from its top (who asks, what) — never its keys with the question cut off above
      const sc = questions.parentElement;
      if (arrived && sc && arrived.getBoundingClientRect) sc.scrollTop += (arrived.getBoundingClientRect().top - sc.getBoundingClientRect().top) / layoutScale(sc) - 4;
      trayEdge(sc);
    });
    const states = $('gc-states'), stateNodes = [];
    const pendingQ = (group.questions || []).find(q => q.state === 'pending');
    const needsYou = t => t.state === 'waiting for approval' || t.state === 'held' || (t.state === 'queued' && group.paused);
    let continueShown = false;
    const visible = group.turns.filter(t => ['queued', 'held', 'connecting', 'running', 'waiting for approval', 'waiting for answer', 'stopping'].includes(t.state)
      || (needsRetry(t) && t.origin === latestOrigin));
    for (const t of visible.sort((a, b) => needsYou(b) - needsYou(a))) {
      if (t.state === 'waiting for answer' && (group.questions || []).some(q => q.turnId === t.id && q.state === 'pending')) continue;
      // review r8: a turn that did not finish (cut short, a limit, an empty reply, a refusal) is held in the hold tone, never the failure red
      const tone = ['failed', 'interrupted'].includes(t.state) ? ' bad' : ['held', 'waiting for approval', 'queued', 'stopped', 'unfinished'].includes(t.state) ? ' hold' : '';
      const showContinue = t.state === 'queued' && group.paused && !continueShown; if (showContinue) continueShown = true;
      const activity = t.state !== 'running' ? '' : t.reasoning ? 'thinking'
        : t.draftSteps?.some(step => !step.done) ? 'using a tool' : t.draft ? 'responding' : 'working';
      const rowSig = JSON.stringify([activity, t.summary, t.state, t.reason, t.quiet, t.agentId, t.approval, tone, group.paused, showContinue, pendingQ && pendingQ.agentId, name(t.agentId), colorOf(t.agentId)]);
      const kept = stateRows.get(t.id);
      if (kept && kept._gcSig === rowSig) { stateNodes.push(kept); continue; }
      const row = h('div', { class: 'gc-state' + tone + (needsRetry(t) ? ' gc-failed-turn' : ''), 'data-turn-id': t.id });
      row._gcSig = rowSig; stateRows.set(t.id, row); stateNodes.push(row);
      // a queued turn says WHY it waits: the pause, or a question someone else owes an answer to
      const what = t.quiet && ['connecting', 'running'].includes(t.state) ? 'no recent activity; still running'
        : t.state === 'queued' && group.paused ? 'paused — CONTINUE runs it, or send a new message'
        : t.state === 'queued' && pendingQ && pendingQ.agentId !== t.agentId ? 'waits for your answer to ' + name(pendingQ.agentId)
        : t.reason && t.state === 'queued' ? t.reason
        : activity || (endedWhy(t) ? VERB[t.state] + ' — ' + endedWhy(t) : VERB[t.state] || t.state);
      const phrase = t.approval && typeof Chat !== 'undefined' && Chat.consentPhrase ? String(Chat.consentPhrase(t.approval) || '').trim() : '';
      const said = t.approval ? (phrase ? 'wants to ' + phrase : 'needs approval: ' + String(t.approval.tool || 'an action')) : what;
      row.append(h('span', { class: 'gc-dot', 'aria-hidden': 'true' }, '●'), h('span', { class: 'gc-verb', style: colorOf(t.agentId) && (!tone || t.approval) ? 'color:' + colorOf(t.agentId) : '' }, name(t.agentId) + (t.summary ? ' · comparison' : '')), h('span', { class: t.approval ? 'gc-what gc-asks' : 'gc-what' }, said));
      if (showContinue) row.append(button('CONTINUE', () => action('resume')));
      if (t.state === 'held' && t.reason) row.append(h('span', { class: 'gc-what' }, t.reason));
      if (t.state === 'held') row.append(button('CONTINUE', () => action('continue')));
      if (needsRetry(t)) row.append(retryKey(t));
      if (t.approval) {
        // the keys first (line one), the argument text under them: a short window clips text, never the decision
        const keys = [], gid = group.id, pid0 = t.approval.promptId, tool0 = String(t.approval.tool || '');
        const labels = tool0 === 'browser.login' ? ['Open login window', 'Deny'] : tool0 === 'browser.login.done' ? ['Done — I\'ve logged in', 'Cancel'] : ['Approve once', 'Deny'];
        ['once', 'deny'].forEach((decision, i) => {
          const k = h('button', { type: 'button', class: 'gc-ok' + (i ? ' deny' : ' lit') }, labels[i]);
          k.addEventListener('click', () => Promise.resolve().then(async () => {
            if (k.disabled) return;
            for (const x of keys) x.disabled = true; k.textContent = i ? (tool0 === 'browser.login.done' ? 'Cancelling…' : 'Denying…') : 'Sending…';
            try { await api({ op: 'answer', id: gid, promptId: pid0, decision }); }
            catch (e) { for (const x of keys) x.disabled = false; k.textContent = labels[i]; throw e; }
          }).catch(showError));
          keys.push(k);
        });
        const keyRow = h('div', { class: 'gc-ok-row' }); keyRow.append(...keys); row.append(keyRow);
        if (Number.isFinite(t.approval.expiresAt)) {
          const at = new Date(Math.ceil(t.approval.expiresAt / 60000) * 60000);   // the chat's own words and its minute, rounded up (chat.js consentDeadline)
          row.append(h('time', { class: 'gc-expiry', datetime: at.toISOString() }, 'No answer by ' + at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) + ': it won\'t run'));
        }
        // every character of the request is one click away under the keys — exactly where the desk card offers it
        // (Chat.consentInspect: a file change as a file, a command as a command; none for a login or a station sentence)
        const ins = typeof Chat !== 'undefined' && Chat.consentInspect ? Chat.consentInspect(t.approval) : null;
        if (ins) {
          const pid = t.approval.promptId;
          const detail = h('details', { class: 'gc-approval gc-inspect', ontoggle: () => { if (detail.open) inspectOpen.add(pid); else inspectOpen.delete(pid); } });
          detail.open = inspectOpen.has(pid);   // a re-render keeps the panel the Commander opened
          const idle = ins.copyLabel || 'COPY';
          const copy = h('button', { type: 'button', class: 'bb gc-copy' }, idle);
          copy.addEventListener('click', () => {
            const done = ok => { copy.textContent = ok ? '✓ COPIED' : 'COPY FAILED: select the text'; setTimeout(() => { copy.textContent = idle; }, 1400); };
            // the one clipboard (a selection copy where the clipboard API is refused): COPIED only when the copy happened
            U.copyText(ins.copy || ins.text).then(done);
          });
          detail.append(h('summary', {}, ins.label || 'Inspect the full request (secrets redacted)'), h('pre', {}, ins.text), copy);
          row.append(detail);
        }
      }
    }
    for (const [tid, node] of stateRows) if (!stateNodes.includes(node)) stateRows.delete(tid);
    for (const n of [...states.children]) if (!stateNodes.includes(n)) n.remove();
    for (let i = 0; i < stateNodes.length; i++) { const cur = states.children[i]; if (cur !== stateNodes[i]) states.insertBefore(stateNodes[i], cur || null); }
    while (states.children.length > stateNodes.length) states.lastElementChild.remove();
    /* Message attachments belong to their turn. Retain the shelf for agent outputs and
       legacy uploads whose original message was never recorded; don't invent that association. */
    const attachedIds = new Set(group.messages.flatMap(m => m.artifactIds || []));
    const sharedFiles = group.artifacts.filter(f => !attachedIds.has(f.id));
    const files = $('gc-files'); files.replaceChildren();
    files.parentElement.hidden = !sharedFiles.length;
    paintFilesToggle(sharedFiles.length);
    for (const f of sharedFiles) {
      const chip = h('button', { type: 'button', class: 'gc-file' + (openedFile === f.id ? ' open' : ''), 'aria-label': 'Open shared file ' + f.name, onclick: () => openFile(group.id, f).catch(showError) });
      chip.append(h('span', { class: 'tc-glyph', 'aria-hidden': 'true' }, '▤'), h('span', {}, f.name)); files.append(chip);
    }
    recipientLabel();
    if (Chat.refreshGroupControls) Chat.refreshGroupControls();
    // follow the newest message LAST: the turn-state, question and file strips below the log were just rebuilt, and
    // they take height from it — scrolling before they grew left the newest reply hidden under them
    const newest = group.messages.at(-1), draft = group.turns.find(t => t.draft || t.draftSteps?.length);
    settleTranscript(log, anchor, [newest?.id, draft?.id, draft?.draft?.length, draft?.draftSteps?.length, visible.filter(needsRetry).map(t => t.id)].join('|'));
  }
  function renderMessageAttachments(row, id, files) {
    const view = h('div', { class: 'chat-attach-view gc-attachments', 'aria-label': 'Message attachments' });
    for (const file of files) {
      const image = /\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(file.name);
      const chip = h('button', { type: 'button', class: image ? 'gc-attachment-image' : 'gc-file', 'aria-label': 'Open attachment ' + file.name,
        onclick: () => openFile(id, file).catch(showError) });
      if (image) {
        const img = h('img', { alt: file.name, loading: 'lazy' }); chip.append(img);
        fetch('/api/groups?id=' + encodeURIComponent(id) + '&file=' + encodeURIComponent(file.id)).then(r => {
          if (!r.ok) throw Error('Attachment preview unavailable'); return r.blob();
        }).then(blob => {
          if (!img.isConnected || active?.id !== id) return;
          const url = URL.createObjectURL(blob), free = () => URL.revokeObjectURL(url);
          img.addEventListener('load', free, { once: true }); img.addEventListener('error', free, { once: true }); img.src = url;
        }).catch(() => { img.remove(); });
      }
      chip.append(h('span', {}, file.name)); view.append(chip);
    }
    row.append(view);
  }
  function recipientLabel() {
    const e = $('gc-recipients'), route = addresses($('chat-input')?.value);
    showMode(route);
    const aim = active?.id + '|' + selected.join() + '|' + (replyTo || '');
    if (aim !== aimed && typeof Composer !== 'undefined') Composer.touched();   // whom the words are for is saved with them; a repaint that changed nothing must not put off the save of what is typed
    aimed = aim;
    const label = route.recipients.map(name).join(', ');
    if (label === e._gcSig) return;
    e._gcSig = label;
    e.replaceChildren();
    if (!label) return;
    e.append(document.createTextNode('to'), h('span', { class: 'gc-to' }, label));
    e.append(h('button', { type: 'button', class: 'bb', 'aria-label': 'Cancel reply to ' + label,
      onclick: () => { selected = []; replyTo = null; recipientLabel(); $('chat-input').focus(); } }, '✕'));
  }
  /* Inline files belong to the message's author and version. Prefer its run's published copy, otherwise the
     newest copy that author had shared when the message was written. An old reply must never open a later
     revision or another agent's same-named file. If no unambiguous shared version exists, use that author's
     workspace file through Chat's normal file resolver. */
  const sharedBlobs = new Map();   // artifact id -> Promise<blob url> (immutable versions: safe to keep)
  function sharedFor(groupId, p, agentId, messageId) {
    const g = group && group.id === groupId ? group : null; if (!g || !agentId) return null;
    const m = (g.messages || []).find(x => x.id === messageId && x.author === agentId);
    if (!m) return null;
    const clean = v => String(v || '').replace(/\\/g, '/').replace(/^\.\//, '');
    const want = clean(p);
    const available = (g.artifacts || []).filter(a => {
      if (a.agentId !== agentId) return false;
      if ((m.artifactIds || []).includes(a.id) || (m.runId && a.runId === m.runId)) return true;
      if (Number.isFinite(m.seq) && Number.isFinite(a.messageSeq)) return a.messageSeq < m.seq;
      return Number.isFinite(m.at) && Number.isFinite(a.createdAt) && a.createdAt <= m.at;
    });
    let matching = available.filter(a => clean(a.sourcePath) === want);
    if (!matching.length) matching = available.filter(a => clean(a.sourcePath).endsWith('/' + want));
    // A bare filename may identify a single authored path; two different paths are ambiguous.
    if (!matching.length && !want.includes('/')) matching = available.filter(a => a.name === want);
    if (!matching.length || new Set(matching.map(a => clean(a.sourcePath) || a.name)).size !== 1) return null;
    const attached = matching.filter(a => (m.artifactIds || []).includes(a.id));
    const fromRun = m.runId && matching.filter(a => a.runId === m.runId);
    const versions = attached.length ? attached : (fromRun && fromRun.length ? fromRun : matching);
    // The ledger appends immutable versions in publication order (including equal timestamps).
    return versions[versions.length - 1];
  }
  function fileRefs(groupId, agentId, messageId, projectRoot) {
    const own = (typeof Chat !== 'undefined' && Chat.workspaceFileRefs) ? Chat.workspaceFileRefs(agentId, 'group:' + groupId + ':' + messageId, projectRoot || null) : null;
    return {
      // Resolve against the latest ledger at click time, while retaining this message's author/version.
      // Capture runs before the workspace opener, so a published immutable copy takes precedence.
      wire: (a, p) => {
        a.addEventListener('click', ev => {
          const art = sharedFor(groupId, p, agentId, messageId); if (!art) return;
          ev.preventDefault(); ev.stopImmediatePropagation();
          openFile(groupId, art).catch(showError);
        }, true);
        if (own) own.wire(a, p);
      },
      image: p => {
        const art = sharedFor(groupId, p, agentId, messageId);
        if (!art) return own ? own.image(p) : Promise.reject(new Error('no file'));
        if (!sharedBlobs.has(art.id)) sharedBlobs.set(art.id, Chat.imageBlobUrl('/api/groups?id=' + encodeURIComponent(groupId) + '&file=' + encodeURIComponent(art.id), art.sourcePath || art.name));
        return sharedBlobs.get(art.id);
      }
    };
  }
  // the shared shelf's fold, remembered per group (closed until the Commander opens it — the files are one click away)
  const filesKey = id => 'starnet.gc.filesOpen.' + id;
  function filesOpen() { try { return !!(active && localStorage.getItem(filesKey(active.id)) === '1'); } catch (_) { return false; } }
  function paintFilesToggle(n) {
    const tog = $('gc-files-tog'), open = filesOpen(); if (!tog) return;
    tog.replaceChildren(h('span', { class: 'tc-glyph', 'aria-hidden': 'true' }, '▤'), document.createTextNode('shared files'), h('span', { class: 'gc-files-n' }, String(n)), h('span', { class: 'gc-files-caret', 'aria-hidden': 'true' }, open ? '▾' : '▸'));
    tog.setAttribute('aria-expanded', open ? 'true' : 'false');
    tog.setAttribute('aria-label', (open ? 'Hide ' : 'Show ') + n + ' shared file' + (n === 1 ? '' : 's'));
    $('gc-files').hidden = !open;
  }
  function toggleFiles() {
    if (!active) return;
    const open = !filesOpen();
    try { if (open) localStorage.setItem(filesKey(active.id), '1'); else localStorage.removeItem(filesKey(active.id)); } catch (_) {}
    paintFilesToggle($('gc-files').children.length);
  }
  async function openFile(id, file) {
    const response = await fetch('/api/groups?id=' + encodeURIComponent(id) + '&file=' + encodeURIComponent(file.id));
    if (!response.ok) throw new Error('Could not open this shared file');
    const blob = await response.blob();
    if (active?.id !== id) return;
    const preview = $('gc-preview'); preview.replaceChildren();
    if (openedFileUrl) URL.revokeObjectURL(openedFileUrl);
    const url = URL.createObjectURL(blob);
    openedFileUrl = url; openedFile = file.id; lastPaint = ''; paint();
    const closeFile = () => { URL.revokeObjectURL(url); openedFileUrl = null; openedFile = null; preview.replaceChildren(); lastPaint = ''; paint(); };
    // CLOSE sits in the head beside SAVE: it used to trail the whole file body, so a long file hid its own way out
    const head = h('div', { class: 'gc-preview-head' });
    head.append(h('h4', {}, file.name), h('small', {}, 'version ' + file.hash.slice(0, 12)), h('a', { href: url, download: file.name }, 'SAVE FILE'), button('CLOSE FILE', closeFile));
    preview.append(head);
    if (/\.(png|jpe?g|gif|webp|avif|bmp)$/i.test(file.name)) {
      preview.append(h('img', { class: 'gc-file-image', src: url, alt: file.name }));
    } else if (/\.(md|txt|csv|json|log|js|ts|py|html|css|xml|ya?ml|svg)$/i.test(file.sourcePath || file.name)) {
      // the transcript's own markdown look (headings, lists, tables): .cmsg .body is what those styles key on
      const content = await blob.text(), body = h('div', { class: 'gc-message cmsg agent gc-doc' }), inner = h('div', { class: 'body' });
      body.append(inner);
      if (/\.md$/i.test(file.sourcePath || file.name) && Chat.renderProse) Chat.renderProse(inner, content); else inner.textContent = content;
      preview.append(body);
    } else preview.append(h('p', {}, 'This file can be saved and opened in its associated application.'));
    // bring the opened file into view inside the tray (questions and turn rows sit above it)
    const sc = preview.closest('.gc-tray-scroll'); if (sc) sc.scrollTop = Math.max(0, preview.offsetTop - sc.offsetTop);
  }

  /* ---------- STARTING A GROUP ----------
     A direct chat becomes a group the moment a second agent joins it — from the + key or by picking an @agent. The
     backend records the membership FIRST; nothing on screen says "in this chat" until /api/groups answered (the old
     picker showed staged rows as IN THIS CHAT and saved nothing until a SAVE that sat below the window's edge with a
     real-size crew — so "add one and minimize" lost it every time; truthful telemetry).
     The General home stream is never converted: it stays the station's casual line, and a fresh group starts beside it
     (the same rule the rail's + NEW keeps — General is never rebound). */
  /* THE WHOLE CHAT GOES INTO ITS GROUP (0.17.0 review, F10). The page holds the newest 120 messages of a long chat (historyfit.js
     HISTORY_CAP: what it draws and what a model is sent) and the group was made of those, without a word about the rest. The
     station has every one: the ones before the page's first are read from it (wholeDialogue). fitOneGroup -> { rows, earlier },
     earlier = how many of the oldest do not fit in the one request a group is made with (2 MiB, sidecar/group-run-files.js readRequest). */
  const CREATE_BYTES = (2 << 20) - 16384, MESSAGE_MAX = 100000;   // (…of one message the station keeps that many characters, and says that it was cut)
  const cutShort = origin => (origin.history || []).some(m => m && m.truncated) || typeof HistoryFit !== 'undefined' && (origin.history || []).length >= HistoryFit.HISTORY_CAP;
  // only the dialogue: the local markers (a run-failed / stopped line, a history-cap marker, a status line) are this
  // page's records, not anyone's words — imported, every member would read them as the lead's (chat.js historyWindowFrom).
  // Nor what a tool gave back, a reply without words, or what the station itself sent a run (a screen capture): the chat shows none of them
  const isSaid = m => !!m && !m.truncated && !m.sys && !m.error && (m.role === 'user' || m.role === 'assistant') && !!(String(m.content || '').trim() || m.attachments?.length) &&
    !(typeof TurnMerge !== 'undefined' && TurnMerge.stationSent && TurnMerge.stationSent(m));
  const dialogueHere = origin => (origin.history || []).filter(isSaid);
  async function wholeDialogue(origin) {
    const unread = () => new Error('The earlier messages of this chat could not be read, so no group was made. Try again in a moment.');
    const all = await Workstreams.readForExport(origin, url => Harness.api.get(url)).catch(() => { throw unread(); });
    if (all && all.partial) throw unread();
    const said = !all ? [] : all.rows.filter(isSaid), mine = dialogueHere(origin), first = Math.min(...mine.map(m => Number(m && m.rowId) || Infinity));
    if (first === Infinity) return said.length > mine.length ? said : mine;   // none of the page's rows names its place: the station's own copy is the chat
    // a message the page holds without its place yet (ahead of the first that has one) is not taken twice
    const loose = mine.slice(0, mine.findIndex(m => Number(m && m.rowId) === first)), same = m => m.role + '\n' + m.content, known = new Set(loose.map(same));
    return said.filter(m => Number(m.rowId) < first && !(known.has(same(m)) && !(m.ts < loose[0].ts - 5000))).concat(mine);
  }
  function fitOneGroup(all) {
    const rows = all.map(m => ({ role: m.role, content: typeof m.content === 'string' && m.content.length > MESSAGE_MAX ? m.content.slice(0, MESSAGE_MAX + 1) : m.content, ts: m.ts, agentId: m.agentId, attachments: m.attachments, projectRoot: m.projectRoot }));
    if (JSON.stringify(rows).length * 3 < CREATE_BYTES) return { rows, earlier: 0 };   // (at most three bytes a character)
    const size = new TextEncoder();
    let from = rows.length;
    for (let left = CREATE_BYTES; from > 0; from--) if ((left -= size.encode(JSON.stringify(rows[from - 1])).length + 1) < 0) break;
    return { rows: rows.slice(from), earlier: from };
  }
  function isGeneral(ws) { return !!ws && typeof Workstreams !== 'undefined' && typeof Workstreams.generalId === 'function' && Workstreams.generalId() === ws.id; }
  async function startGroup(origin, ids, opts = {}) {   // opts.kickoff: the lead's next turn, when an agent brought the crew in; opts.sending: a message in the box names them
    if (!origin) throw new Error('Open a chat first');
    if (origin.conversationMode === 'group') throw new Error('This chat is already a group');
    const lead = origin.agentId || 'agent', general = isGeneral(origin);
    const members = [lead, ...ids.filter(id => id !== lead)];
    // THE chat being converted must be idle (not merely the one on screen): a reply still running there would be lost to the
    // group, its approval cards hidden and its STOP retargeted. group.add waits for that reply instead (drainAfterRun).
    const idle = () => { if (!general && typeof Channels !== 'undefined' && Channels.isBusy && Channels.isBusy(origin.id)) throw new Error(name(lead) + ' is still working in this chat. Let the run finish (or stop it), then add agents.'); };
    idle();
    // the group is made of this chat's WHOLE dialogue: a history still packed (save v7) is read back first, and one that cannot be read stops the
    // conversion rather than make a group that is missing its earlier turns
    if (typeof Workstreams !== 'undefined' && Workstreams.needsHydration && Workstreams.needsHydration(origin) && typeof Chat !== 'undefined' && Chat.hydrateHistory) {
      if (!(await Chat.hydrateHistory(origin)).complete) throw new Error('Conversation history could not be restored.');
    }
    if (typeof App !== 'undefined' && App.pushRoster) await App.pushRoster();   // the backend must know every agent it seats
    const whole = general ? null : fitOneGroup(cutShort(origin) ? await wholeDialogue(origin) : dialogueHere(origin));
    idle();   // reading takes a moment: a message sent meanwhile is on its way
    // a chat too long for one group stays as it is, complete, and the group opens beside it with the newest of it (as General's do)
    const beside = general || whole.earlier > 0;
    const id = beside ? 'ws_' + uid().replace(/-/g, '').slice(0, 20) : origin.id;
    const title = general ? members.map(name).join(' + ') : (origin.title || 'Group chat') + (beside ? ' (group)' : '');
    // from General the new group carries the request it was made for (only that: General's own history stays in General)
    const ask = general && opts.kickoff ? [...(origin.history || [])].reverse().find(m => m && m.role === 'user' && !m.sys && String(m.content || '').trim()) : null;
    const kick = opts.kickoff ? { kickoff: opts.kickoff } : {};
    const g = await api(general ? { op: 'create', id, members, leadId: lead, title, ...(ask ? { history: [{ role: 'user', content: ask.content, ts: ask.ts }], originalAgentId: lead } : {}), ...kick }
      // anchored: this chat already works in that folder, so one that is gone does not refuse the group: it starts without it, and says so
      : { op: 'create', id, ...(beside ? { earlier: { count: whole.earlier, chatId: origin.id } } : { conversionKey: origin.id }), ...(origin.projectRoot ? { projectRoot: origin.projectRoot, anchored: true } : {}), history: whole.rows, originalAgentId: lead, members, leadId: lead, title, ...kick });
    adopt(g); save();
    // you went on writing in the chat that stays: that draft and its files are for its own agent, and so do you stay
    const writing = beside && opts.sending && typeof Composer !== 'undefined' && !Composer.isEmpty(origin.id);
    const still = (!active || active.id === origin.id) && !writing;
    // the words and files in the box travel with the conversation (a chat that became the group keeps its id, so its box is already
    // the group's). A message sent to the group has left the box and goes by itself (chat.js holdForUploads).
    if (beside && still && !opts.sending && typeof Composer !== 'undefined') Composer.move(origin.id, g.id);
    if (pickerFor === origin.id) pickerFor = g.id;
    if (writing && active?.id === origin.id && typeof StationUI !== 'undefined') StationUI.notify?.('The new group “' + g.title + '” is in your chat list.', 'good', undefined, { go: { ws: g.id } });
    if (!still) return g;   // you moved on while it was created: it waits in the rail, you are not pulled back
    active = null;   // a same-id conversion must rebind COMMS (bind returns early for the session it already shows)
    if (typeof App !== 'undefined' && App.openWorkstream) App.openWorkstream(g.id);
    if (typeof Chat !== 'undefined' && Chat.load) Chat.load(Workstreams.get(g.id));
    if (!active) bind(Workstreams.get(g.id));   // nothing else rebound COMMS: show the group we just made
    if (active?.id === g.id) { group = g; lastPaint = ''; paint(); if (g.earlier) say(earlierLine(g)); }
    return g;
  }
  // configure carries the revision it read; any turn-state write bumps it, so a busy group answers 409 — re-read and retry
  async function configureMembers(id, change) {
    for (let attempt = 0; ; attempt++) {
      const fresh = await api(null, '?id=' + encodeURIComponent(id));
      const members = change(fresh.members.slice());
      try {
        return await api({ op: 'configure', id, revision: fresh.revision, members, leadId: members.includes(fresh.leadId) ? fresh.leadId : members[0] });
      } catch (e) { if (attempt >= 3 || !/Session changed/i.test(e.message || '')) throw e; }
    }
  }

  /* ---------- AN AGENT BRINGS CREW IN (station.control group.add, Andrew 2026-10-13) ----------
     "add 2 agents into this chat … it actually refused to do it, I have to manually add it myself". The SAME paths the
     + Add agents key takes, for three shapes of chat:
     - a group: each new member is invited now (safe while a turn runs — the group keeps going);
     - a chat with no reply running: it converts now, exactly as the key does (General opens a new group beside it);
     - the chat whose reply IS running — the run that asked: the join waits for that reply to end. A chat cannot change
       shape under a live reply (the reply, its approval cards and STOP belong to the one-on-one chat), so the join is
       saved on the conversation and lands through the same startGroup the moment the reply ends; a stop, a failed reply
       or a reload drops it and says so in the chat. The agent is told "joining when your reply ends", never "added". */
  const agentNames = ids => { const n = ids.map(name); return n.length > 1 ? n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1] : (n[0] || 'nobody'); };
  async function addAgents(ws, ids, caller) {
    if (!ws) throw new Error('that chat no longer exists');
    if (ws.conversationMode === 'group') {
      const fresh = await api(null, '?id=' + encodeURIComponent(ws.id));
      const add = ids.filter(id => !(fresh.members || []).includes(id));
      if (!add.length) throw new Error(agentNames(ids) + (ids.length > 1 ? ' are' : ' is') + ' already in this chat');
      if (typeof App !== 'undefined' && App.pushRoster) await App.pushRoster();   // the backend must know every agent it seats
      let g = fresh;
      for (const agentId of add) g = await api({ op: 'invite', id: ws.id, agentId });
      adopt(g); save();
      if (active?.id === g.id) { group = g; lastPaint = ''; paint(); }
      return { added: add, members: g.members };
    }
    const lead = ws.agentId || 'agent', add = ids.filter(id => id !== lead);
    if (!add.length) throw new Error(name(lead) + ' is already this chat\'s agent: name someone else from the crew');
    if (typeof Channels !== 'undefined' && Channels.isBusy && Channels.isBusy(ws.id)) {
      // only the run that asked may queue its own chat's change (any other live reply there: refuse, never queue blind)
      const runId = String((Channels.runIdOf && Channels.runIdOf(ws.id)) || '');
      if (!caller || String(caller.streamId || '') !== ws.id || !runId || runId !== String(caller.runId || '')) {
        throw new Error(name(lead) + ' is still answering in that chat: add agents after that reply ends');
      }
      const cur = ws.pendingJoin && ws.pendingJoin.runId === runId ? ws.pendingJoin.ids : [];
      const all = [...new Set([...cur, ...add])].slice(0, 10);
      // what the Commander already answered in that run's Task Brief (the sidecar's host stamp): the kickoff starts from it
      const brief = typeof caller.brief === 'string' && caller.brief.trim() ? caller.brief.trim().slice(0, 600)
        : (ws.pendingJoin && ws.pendingJoin.runId === runId && ws.pendingJoin.brief) || '';
      ws.pendingJoin = { runId, ids: all, at: Date.now(), ...(brief ? { brief } : {}) }; save();
      return { joining: true, agents: all.map(name), note: agentNames(all) + (all.length > 1 ? ' join ' : ' joins ')
        + (isGeneral(ws) ? 'a new group chat that opens beside General' : 'this chat (it becomes a group chat, its history kept)')
        + ' the moment this reply ends. If the reply is stopped or fails, nobody is added and the Commander is told in the chat.' };
    }
    const g = await startGroup(ws, add);
    return { added: add, members: g.members, group: g.id, title: g.title };
  }
  // a line in the chat itself that says what did NOT happen (saved: it is still there after a reload), plus the bell
  function notAdded(ws, ids, why, tone) {
    const text = agentNames(ids) + (ids.length > 1 ? ' were' : ' was') + ' not added to this chat: ' + why + '.';
    if (ws && Array.isArray(ws.history)) { ws.history.push({ role: 'system', sys: true, content: text, ts: Date.now() }); save(); }
    if (ws && typeof Workstreams !== 'undefined' && Workstreams.activeId && Workstreams.activeId() === ws.id && typeof Chat !== 'undefined' && Chat.localLine) Chat.localLine(text);
    if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(text, tone == null ? 'bad' : tone);
    return null;
  }
  // chat.js calls this as the asking reply's teardown ends (after the reply is saved in the history, before a queued
  // follow-up is sent — which then goes to the new group): land the join, or say why it did not happen
  async function drainAfterRun(wsId, runId, how) {
    const ws = typeof Workstreams !== 'undefined' && Workstreams.get ? Workstreams.get(wsId) : null;
    const job = ws && ws.pendingJoin;
    if (!job || (runId && job.runId !== String(runId))) return null;
    ws.pendingJoin = null; save();
    if (how && how.stopped) return notAdded(ws, job.ids, 'the reply was stopped before it finished');
    if (ws.lastRunOk === false) return notAdded(ws, job.ids, 'the reply failed before it finished');
    // review r8: a reply that did not FINISH (cut short, a spend or step limit, an empty reply, a refusal) lands no join either — said as
    // itself in the warn tone, never "the reply failed" in red (lastRunOk is false for a FAILED run alone); a question it asked still lands it
    const endOc = ws.lastRunOk == null && ws.lastRunReason && typeof RunOutcome !== 'undefined' ? RunOutcome.ofWord(ws.lastRunReason) : null;
    if (endOc && !endOc.ok && endOc.outcome !== 'asked' && endOc.outcome !== 'stopped') return notAdded(ws, job.ids, 'the reply did not finish (' + RunOutcome.line(endOc) + ')', 'warn');
    const crew = (typeof App !== 'undefined' && App.agents && App.agents()) || [];
    const ids = job.ids.filter(id => crew.some(a => a && a.id === id));
    if (!ids.length) return notAdded(ws, job.ids, 'they are no longer on the crew');
    try {
      // the lead asked for them to work on the Commander's request: it gets the first turn in the group to hand them their parts
      const kickoff = agentNames(ids) + (ids.length > 1 ? ' have' : ' has') + ' joined this chat at your request. Carry on with the Commander\'s request: give '
        + (ids.length > 1 ? 'each of them their part' : 'them their part') + ' (group.handoff) and do your own.'
        // …starting from what the Commander already answered (review 10-14: from General the new group re-asked "What are
        // we launching?" seconds after they had answered it there)
        + (job.brief ? ' The Commander already answered: ' + String(job.brief).replace(/[\s.;,]+$/, '') + '. Never ask those again.' : '');
      const out = ws.conversationMode === 'group' ? await addAgents(ws, ids, null) : await startGroup(ws, ids, { kickoff });
      if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(agentNames(ids) + (ids.length > 1 ? ' joined ' : ' joined ') + (out && out.title ? '"' + out.title + '"' : 'the chat'), 'good');
      return out;
    } catch (e) { return notAdded(ws, ids, String((e && e.message) || e).replace(/\.$/, '')); }
  }
  // a reload or a closed tab ends every reply (the request dies with the page): a join still waiting on one never lands
  let joinsSettled = false;
  function settleStaleJoins() {
    if (joinsSettled || typeof Workstreams === 'undefined' || !Workstreams.list) return; joinsSettled = true;
    for (const ws of Workstreams.list({ includeArchived: true }) || []) {
      if (!ws || !ws.pendingJoin) continue;
      const live = typeof Channels !== 'undefined' && Channels.isBusy && Channels.isBusy(ws.id) && Channels.runIdOf && String(Channels.runIdOf(ws.id) || '') === ws.pendingJoin.runId;
      if (live) continue;
      const ids = ws.pendingJoin.ids; ws.pendingJoin = null;
      notAdded(ws, ids, 'the reply was interrupted before it finished (the page reloaded or closed)');
    }
  }

  /* ---------- THE @ MENU ----------
     Typing @ in ANY chat lists the crew over the message box: ↑/↓ move, Enter or Tab picks, Esc closes. Picking a
     member writes its handle; picking someone not in the chat adds them first (a direct chat becomes a group). */
  function closeMentions() {
    mentionItems = []; mentionSel = 0; mentionCtx = null;
    const menu = $('gc-mentions'), input = $('chat-input');
    if (menu) { menu.hidden = true; menu.replaceChildren(); }
    if (input?.getAttribute?.('aria-controls') === 'gc-mentions') {
      input.removeAttribute('aria-activedescendant');
      input.setAttribute('aria-expanded', 'false');
      input.setAttribute('aria-controls', 'chat-slash');
    }
  }
  function sameMention() {
    const box = $('chat-input');
    return !!mentionCtx && box?.value === mentionCtx.original &&
      (box.selectionStart == null || (box.selectionStart === mentionCtx.end && box.selectionEnd === mentionCtx.end));
  }
  function mentionQuery() {
    const input = $('chat-input'); if (!input) return null;
    const v = String(input.value || ''); if (v[0] === '/') return null;   // the slash palette owns a leading /
    const caret = typeof input.selectionStart === 'number' ? input.selectionStart : v.length;
    const prefix = v.slice(0, caret), m = prefix.match(/(?:^|\s)@([\w-]*)$/);
    if (!m) return null;
    // Never offer an invite on Enter inside a quote or while the caret is inside a code span or fence.
    const plain = addressText(prefix);
    if (!plain.endsWith('@' + m[1]) || plain.includes('`')) return null;
    return { q: m[1], start: caret - m[1].length - 1, end: caret, original: v };
  }
  // the handle written into the message: the agent's name when it is one word no one else wears, else its stable id
  function handleFor(id) {
    const list = crew(), nm = list.find(a => a.id === id)?.name || id;
    const lower = nm.toLowerCase();
    const clash = list.some(a => a.id !== id && (a.name.toLowerCase() === lower || a.id === nm || a.name.toLowerCase().startsWith(lower + ' ')));
    return /^[\w-]+$/.test(nm) && !clash && lower !== 'all' ? nm : id;
  }
  // A picked handle names an agent, not a guess based on the words that follow it. Track the
  // range in this chat's draft. Edits around it move it; edits to it make it ordinary text.
  const mentionDrafts = new Map(), dispatchedMentions = new WeakMap();
  function editMentions(id, text, caret) {
    const old = mentionDrafts.get(id);
    if (!old || old.text === text) return old;
    const was = old.text;
    let start = 0, end = was.length, next = text.length, floor = 0;
    while (start < end && start < next && was[start] === text[start]) start++;
    // The cursor stands where the edit ended. The words alone cannot say it: "@all @scout" and "@scout" begin alike,
    // and of two equal names one may be picked and the other typed.
    const cut = was.length - (text.length - caret);
    if (cut >= 0 && was.slice(cut) === text.slice(caret)) { end = cut; next = caret; floor = start = Math.min(start, cut, caret); }
    while (end > floor && next > floor && was[end - 1] === text[next - 1]) { end--; next--; }
    const picks = [];
    for (const p of old.picks) {
      const token = '@' + p.handle, at = p.at + token.length <= start ? p.at : p.at >= end ? p.at + next - end : -1;
      // A word typed right before or behind may touch the name for a moment: mentionBindings decides when it is sent.
      if (at >= 0 && text.startsWith(token, at)) picks.push({ ...p, at });
    }
    if (!picks.length) { mentionDrafts.delete(id); return; }
    const draft = { text, picks }; mentionDrafts.set(id, draft); return draft;
  }
  function mentionBindings(id, value) {
    const draft = mentionDrafts.get(id), text = String(value || '').trim();
    if (!draft || draft.text.trim() !== text) return [];
    // Match the server's offsets after trimming and skipping quotes and code. The same handle
    // can occur twice, once picked and once typed as the start of a different agent's name.
    const plain = addressText(text), picked = [];
    for (const { at, handle, agentId } of draft.picks) {
      const token = '@' + handle, prefix = addressText(draft.text.slice(0, at + token.length));
      const pos = prefix.length - token.length;
      if (prefix.endsWith(token) && plain.startsWith(prefix) && (!pos || /\s/.test(plain[pos - 1])) &&
          !/[\w-]/.test(plain.charAt(prefix.length))) picked.push({ at: pos, handle, agentId });
    }
    dispatchedMentions.set(picked, draft);
    return picked;
  }
  function clearMentionBindings(id, picked) {
    if (dispatchedMentions.get(picked) === mentionDrafts.get(id)) mentionDrafts.delete(id);
  }
  function autocomplete() {
    if (active) editMentions(active.id, $('chat-input').value, $('chat-input').selectionEnd);
    const e = $('gc-mentions'); if (!e) return;
    if (mentionBusy) return;
    const ctx = mentionQuery();
    if (!ctx || !active) return closeMentions();
    const inGroup = active.conversationMode === 'group';
    if (inGroup && (!group || group.id !== active.id)) return closeMentions();   // membership not loaded yet: never guess it
    const members = inGroup ? group.members : [active.agentId || 'agent'];
    const q = ctx.q.toLowerCase();
    const score = a => { const n = a.name.toLowerCase(), i = a.id.toLowerCase(); return !q ? 1 : n.startsWith(q) || i.startsWith(q) ? 0 : n.includes(q) || i.includes(q) ? 1 : -1; };
    let items = crew().map(a => ({ id: a.id, name: a.name, member: members.includes(a.id), s: score(a) })).filter(a => a.s >= 0);
    if (!inGroup) items = items.filter(a => !a.member);   // a direct chat is already talking to its own agent
    items.sort((a, b) => (b.member - a.member) || (a.s - b.s));
    if (inGroup && 'all'.startsWith(q) && members.length > 1) items.unshift({ id: 'all', name: 'all', member: true, all: true, s: 0 });
    const prev = mentionItems[mentionSel]?.id;
    mentionCtx = ctx; mentionItems = items;
    mentionSel = Math.max(0, items.findIndex(i => i.id === prev));
    renderMentions();
  }
  function markMention() {
    const input = $('chat-input'), id = 'gc-mention-' + mentionSel;
    input.setAttribute('aria-activedescendant', id);
    const row = $(id);
    row.setAttribute('aria-selected', 'true');
    row.scrollIntoView?.({ block: 'nearest' });
  }
  function renderMentions() {
    const menu = $('gc-mentions');
    if (!mentionItems.length || !active) return closeMentions();
    const inGroup = active.conversationMode === 'group', lead = name(active.agentId || 'agent');
    const general = !inGroup && isGeneral(active);
    const list = h('div', { class: 'gc-options scrolly' });
    const invite = inGroup ? 'Add to this chat' : general ? 'New group with ' + lead : 'Start a group with ' + lead;
    const heading = mentionItems[0].member ? 'Mention' : invite;
    const head = h('div', { class: 'gc-pop-head', role: 'presentation' }, heading);
    head.append(h('span', { class: 'gc-keys', 'aria-hidden': 'true' }, '↑↓ select · Enter'));
    menu.replaceChildren(head, list);
    mentionItems.forEach((item, i) => {
      if (i && !item.member && mentionItems[i - 1].member) list.append(h('div', { class: 'gc-divider', role: 'presentation' }, invite));
      const row = h('button', { type: 'button', class: 'gc-mention', role: 'option', id: 'gc-mention-' + i,
        tabindex: '-1', 'aria-selected': String(i === mentionSel), 'data-agent': item.id,
        onmousedown: ev => ev.preventDefault(), onclick: () => acceptMention(item) });
      if (mentionBusy) row.setAttribute('disabled', '');
      if (item.all) {
        const faces = h('span', { class: 'gc-all', 'aria-hidden': 'true' });
        for (const id of group.members.slice(0, 2)) faces.append(portrait({ id }, 22, 26));
        row.append(faces);
      } else row.append(portrait(item, 28, 32));
      const label = item.all ? '@all' : item.name;
      const title = h('span', { class: 'gc-mn' }, label);
      const color = colorOf(item.id); if (color) title.style.color = color;
      const action = item.all ? 'Everyone' : !item.member ? '+ Add' : item.id === group.leadId ? 'Lead' : 'Member';
      const handle = item.all ? 'all' : handleFor(item.id);
      const detail = item.member ? 'In this chat' : invite + (general ? ' beside General' : '');
      row.setAttribute('aria-label', label + ', ' + action + ', ' + detail);
      row.append(title);
      if (handle !== label && !item.all) row.append(h('span', { class: 'gc-handle' }, '@' + handle));
      row.append(h('span', { class: 'gc-mt' + (item.member ? '' : ' gc-invite') }, action));
      list.append(row);
    });
    if (mentionItems.some(i => !i.member)) menu.append(h('div', { class: 'gc-mention-note', role: 'presentation' },
      mentionBusy ? 'Adding…' : general ? 'Opens beside General. Your current chat stays here.' : 'Added agents can see this conversation and its files.'));
    menu.hidden = false;
    const input = $('chat-input');
    input.setAttribute('aria-controls', 'gc-mentions');
    input.setAttribute('aria-expanded', 'true');
    markMention();
  }
  async function acceptMention(item) {
    const ctx = mentionCtx, input = $('chat-input');
    if (!item || !ctx || !input || mentionBusy) return;
    if (!sameMention()) return closeMentions();
    const ws = active, target = selected, inGroup = ws?.conversationMode === 'group';
    // Reject a reserved address before an invitation could share the conversation.
    const handle = item.all ? 'all' : handleFor(item.id);
    if (!item.all && handle.toLowerCase() === 'all') {
      closeMentions();
      return showError(new Error('@all reaches everyone. Give this agent a unique name to mention them individually.'));
    }
    if (!item.member) {
      let destination = ws.id;
      mentionBusy = true; renderMentions();
      try {
        if (ws.conversationMode === 'group') {
          const result = await api({ op: 'invite', id: ws.id, agentId: item.id });
          if (active?.id === ws.id) { group = result; adopt(result); paint(); }   // record the new member now, so the rail lists the group under them
        } else destination = (await startGroup(ws, [item.id])).id;
      } catch (e) {
        if (active?.id === ws.id) { closeMentions(); showError(e); }
        return;
      } finally { mentionBusy = false; }
      // A slow invite may finish in another chat. Its target, draft and focus belong to that chat.
      if (active?.id !== destination) return;
    }
    // A new reply target or a rewritten draft belongs to the user, even in the same chat.
    // A direct chat becoming a group rebinds the box (and replaces its empty selection).
    const cur = input.value, head = ctx.original.slice(0, ctx.end);
    if (!cur.startsWith(head) || (inGroup && selected !== target)) {
      if (mentionCtx === ctx) closeMentions();
      return;
    }
    input.value = cur.slice(0, ctx.start) + '@' + handle + ' ' + cur.slice(ctx.end).replace(/^ /, '');
    const kept = editMentions(active.id, input.value, ctx.start + handle.length + 2)?.picks || [];
    if (!item.all) {
      const picks = kept.filter(p => p.at !== ctx.start);
      picks.push({ at: ctx.start, handle, agentId: item.id });
      mentionDrafts.set(active.id, { text: input.value, picks });
    }
    const caret = cur === ctx.original ? ctx.start + handle.length + 2 : input.value.length; if (input.setSelectionRange) input.setSelectionRange(caret, caret);
    selected = []; replyTo = null; recipientLabel(); closeMentions(); if (input.focus) input.focus();
    if (typeof Composer !== 'undefined') Composer.touched?.();
    if (typeof Chat !== 'undefined' && Chat.autoGrowInput) Chat.autoGrowInput();
  }
  // Chat's composer keydown asks here first: while the @ menu is open it owns ↑ ↓ Enter Tab Esc
  function mentionKey(e) {
    const list = $('gc-mentions');
    if (!mentionItems.length || !list || !list.children.length) return false;
    if (!sameMention()) { closeMentions(); return false; }
    const n = mentionItems.length;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      $('gc-mention-' + mentionSel).setAttribute('aria-selected', 'false');
      mentionSel = (mentionSel + (e.key === 'ArrowDown' ? 1 : -1) + n) % n;
      markMention(); return true;
    }
    if ((e.key === 'Enter' && !e.shiftKey && !e.isComposing) || (e.key === 'Tab' && !e.shiftKey)) { e.preventDefault(); acceptMention(mentionItems[mentionSel]); return true; }
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMentions(); return true; }
    return false;
  }
  // @handles in a DIRECT chat that name another crew agent exactly (id, or a name only they wear) — the send path
  // turns that chat into a group with them before sending, so "@finn take a look" reaches FINN from any chat
  function mentionTargets(text, ws) {
    if (!ws || ws.conversationMode === 'group') return [];
    const plain = String(text || '').replace(/```[\s\S]*?```|`[^`]*`/g, '').replace(/^>.*$/gm, '');
    const list = crew(), out = [];
    for (const m of plain.matchAll(/(?:^|\s)@(?=[\w-])/g)) {
      const rest = plain.slice(m.index + m[0].length), hd = rest.match(/^[\w-]+/)[0];
      if (hd.toLowerCase() === 'all') continue;   // a broadcast must never invite an individual
      const named = list.filter(a => rest.slice(0, a.name.length).toLowerCase() === a.name.toLowerCase() && !/[\w-]/.test(rest.charAt(a.name.length)));
      const best = Math.max(0, ...named.map(a => a.name.length)), longest = named.filter(a => a.name.length === best);
      const exact = best > hd.length ? null : list.find(a => a.id === hd);
      const hits = exact ? [exact] : longest;
      if (hits.length !== 1) continue;
      const id = hits[0].id; if (id !== (ws.agentId || 'agent') && !out.includes(id)) out.push(id);
    }
    return out;
  }
  const converting = new Map();   // origin id → the conversion in flight (a second Enter must not create a second group)
  async function startWith(ids) {
    const origin = active; if (!origin) return null;
    if (converting.has(origin.id)) return converting.get(origin.id);
    const run = (async () => { try { closeMentions(); return await startGroup(origin, ids, { sending: true }); } catch (e) { showError(e); return null; } finally { converting.delete(origin.id); } })();
    converting.set(origin.id, run);
    return run;
  }

  async function answerQuestion(id, questionId, text) {
    const result = await api({ op: 'answerQuestion', id, questionId, text });
    if (active?.id === id) { group = result; lastPaint = ''; paint(); }
    return true;
  }

  function confirmSend(id, originalTarget, picked, waited) {
    unconfirmed.delete(id);
    clearMentionBindings(id, picked);
    // A click always installs a fresh target array, even when it names the same agent again.
    // Consume only what the submitted message used, whether this chat is still open or not.
    if (aims.get(id)?.selected === originalTarget) aims.delete(id);
    if (active?.id !== id) return;
    if (selected === originalTarget) { selected = []; replyTo = null; }
    if (mentionCtx && !sameMention()) closeMentions();
    if (!waited) say('');   // (one that waited cleared the line as it was entered: what is there now is about another message)
    recipientLabel();
  }

  // The words in the box are no longer the ones whose answer got lost: typed again, they are a new message. While nobody knows whether the
  // first one arrived, only an emptied box says so.
  function leaveAttempt(value) {
    const now = String(value || '').trim(), attempt = active && unconfirmed.get(active.id);
    if (!attempt || sending.has(active.id) || now === attempt.text) return;
    const here = group?.id === active.id ? group : null, arrived = attempt.questionId
      ? here?.questions?.some(q => q.id === attempt.questionId && q.state !== 'pending') : here?.messages?.some(m => m.key === attempt.key);
    if (!now || arrived) unconfirmed.delete(active.id);
  }

  /* WHAT A MESSAGE IS SENT WITH IS FIXED WHEN SEND IS PRESSED (0.17.0 review, F1): its chat, whom it is for, what it answers and
     how many reply. A file may still be uploading then, and all of it can be chosen anew for the next message meanwhile. */
  function asEntered(value) {
    const here = group?.id === active.id ? group : null;
    return { id: active.id, agentId: active.agentId, text: String(value || '').trim(), selected, replyTo, mode, picked: mentionBindings(active.id, value),
      paused: here?.paused, projectRoot: active.projectRoot || here?.projectRoot, question: here?.questions?.find(q => q.state === 'pending') };
  }
  // …of a message that waits: it takes its agents along, out of the box (`to`, as a draft keeps them). made = the new group its words asked for
  function order(value, made) {
    if (made) return { id: made.id, agentId: made.leadId, text: String(value || '').trim(), selected: [], replyTo: null, mode: savedMode(made.id), picked: [], paused: made.paused, projectRoot: made.projectRoot };
    const o = asEntered(value), draft = mentionDrafts.get(o.id), lead = draft ? draft.text.length - draft.text.trimStart().length : 0;
    const picks = draft && draft.text.trim() === o.text ? draft.picks.map(p => ({ at: p.at - lead, handle: p.handle, agentId: p.agentId })) : null;
    if (selected.length || picks) o.to = { replyTo, selected: selected.slice(), ...(picks ? { picks } : {}) };
    aimAt(o.id, null); say('');
    return o;
  }
  // it did not go and its words are back in the box: so are its agents, unless the box is about something else by now
  function reaim(id, to, text) {
    const now = active?.id === id ? { replyTo, selected } : aims.get(id);
    if (to && !now?.selected.length && !mentionDrafts.has(id)) aimAt(id, to, text);
  }
  async function sendText(value, options = {}) {
    if (!String(value || '').trim() && !options.attachments?.length) return false;
    const waited = !!options.order;
    if (!waited && (!active || active.conversationMode !== 'group' || sending.has(active.id))) return false;
    while (waited && sending.has(options.order.id)) await sending.get(options.order.id);
    const entered = options.order || asEntered(value), going = dispatch(entered, value, options, waited);
    sending.set(entered.id, going);
    try { return await going; } finally { if (sending.get(entered.id) === going) sending.delete(entered.id); }
  }
  async function dispatch(entered, value, options, waited) {
    const { id, projectRoot, mode, selected: originalTarget } = entered, agentId = options.attachmentAgent || entered.agentId;
    const text = String(value || '').trim(), picked = text === entered.text ? entered.picked : [];
    const { addressed, everyone, recipients, reply } = addresses(value, entered);
    const round = !addressed && !reply && !recipients.length && mode !== 'lead';
    const independent = mode === 'independent' && (round || everyone);
    // Use the actual routing decision, never just the words. A changed target must not
    // receive the receipt for a different message. A retry must not answer a new question.
    const action = JSON.stringify([text, reply, recipients, picked, round, independent,
      projectRoot || '', (options.attachments || []).map(f => f.id)]);
    let attempt = unconfirmed.get(id);
    if (attempt?.action !== action) {
      const question = entered.question;
      const answering = question && !addressed && !options.attachments?.length &&
        (!recipients.length || (recipients.length === 1 && recipients[0] === question.agentId));
      attempt = { action, text, key: uid(), questionId: answering ? question.id : null };
    }
    try {
      if (attempt.questionId) {
        unconfirmed.set(id, attempt);
        await answerQuestion(id, attempt.questionId, text);
        confirmSend(id, originalTarget, picked, waited);
        return true;
      }
      const artifactIds = [];
      for (const file of options.attachments || []) {
        const attachmentKey = id + ':' + file.id;
        if (sharedAttachments.has(attachmentKey)) { artifactIds.push(sharedAttachments.get(attachmentKey)); continue; }
        const owner = (typeof Composer !== 'undefined' && Composer.attachmentOwner?.(file)) || agentId;
        const response = await fetch('/api/file?agent=' + encodeURIComponent(owner) + '&path=' + encodeURIComponent(file.path));
        if (!response.ok) throw new Error('Could not share ' + file.name);
        const bytes = new Uint8Array(await response.arrayBuffer());
        if (bytes.length > 8 * 1024 * 1024) throw new Error('Group files can be up to 8 MiB each. ' + file.name + ' is still attached.');
        let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
        const uploaded = await api({ op: 'attach', id, key: file.id, name: file.name, content: btoa(binary) });
        const artifact = uploaded.artifacts.find(a => a.attachmentKey === file.id && a.agentId === 'user');
        if (!artifact) throw new Error('Attachment was not confirmed. Your file is still staged.');
        sharedAttachments.set(attachmentKey, artifact.id); artifactIds.push(artifact.id);
      }
      // a paused group (E-STOP, a restart, PAUSE) resumes INSIDE the send, only once the message is valid
      unconfirmed.set(id, attempt);
      const result = await api({ op: 'send', id, key: attempt.key, text: text || 'Please review the attached files.', replyTo: reply,
        recipients, ...(picked.length ? { picked } : {}), artifactIds, ...(entered.paused ? { resume: true } : {}),
        ...(projectRoot ? { projectRoot } : {}), ...(round ? { all: true } : {}),
        ...(independent ? { independent: true, summarize: true } : {}) });
      for (const file of options.attachments || []) sharedAttachments.delete(id + ':' + file.id);
      confirmSend(id, originalTarget, picked, waited);
      if (active?.id === id && !(group?.revision > result.revision)) { group = result; paint(); }
      return true;
    } catch (e) {
      if (e.refused) unconfirmed.delete(id);   // the station said no: nothing of it is under way, the next press asks anew
      if (active?.id === id) showError(e);
      else if (!waited && typeof StationUI !== 'undefined') StationUI.notify?.('Group message not confirmed. Check the original chat before retrying.', 'bad');
      return false;
    }
  }
  // the last message of this group: did its answer get lost? Then nobody knows whether it arrived
  const unsure = id => unconfirmed.has(id);
  // …the key it went out with: words saved as a draft meanwhile are known by it when the group shows them (composer.js went)
  function keyOf(id, text) { const a = unconfirmed.get(id); return a && !a.questionId && a.text === String(text || '').trim() ? a.key : ''; }
  function isBusy() { return !!(group && group.id === active?.id && group.turns.some(t => ['queued', 'held', 'connecting', 'running', 'waiting for approval', 'waiting for answer', 'stopping'].includes(t.state))); }
  async function stop() {
    const id = active?.id; if (!id) return;
    try {
      const result = await api({ op: 'control', id, action: 'stop-all' });
      if (active?.id === id) { group = result; lastPaint = ''; paint(); }
    } catch (e) { showError(e); }
  }
  async function action(action, extra = {}) {
    const id = active.id; const result = await api({ op: 'control', id, action, ...extra });
    if (active?.id === id) { group = result; lastPaint = ''; paint(); }
  }
  /* ---------- ADD AGENTS ----------
     Two lists, one verb each, and every verb SAVES: + ADD seats the agent on the backend at once (a direct chat
     becomes a group on the first one), ✕ REMOVE takes them out at once. IN THIS CHAT only ever lists what the
     backend confirmed. The lead is marked and cannot be removed — someone must answer an unaddressed message.
     The lists share the window's height and scroll on their own; the footer (status + DONE) never leaves view. */
  async function picker() {
    const open = $('gc-picker');
    if (open) {   // already open: a suspended window comes back up; otherwise one is enough
      const w = open.closest ? open.closest('.term') : null;
      if (w && w.classList.contains('term-suspended')) StationUI.toggleTerm('group-agents');
      return;
    }
    const origin = active;
    pickerFor = origin?.id || null;
    const dialog = h('div', { id: 'gc-picker', class: 'gc-picker' });
    const close = () => StationUI.closeTerm('group-agents');
    dialog.append(h('p', { role: 'status' }, 'Loading agents…'), button('CANCEL', close));
    StationUI.toggleTerm('group-agents', origin?.conversationMode === 'group' ? 'AGENTS IN THIS CHAT' : 'ADD AGENTS', body => body.replaceChildren(dialog), { className: 'gc-picker-win', onClose: () => { dialog.remove(); pickerFor = null; pickerRepaint = null; } });
    try {
      if (App.pushRoster) await App.pushRoster();
      const info = await api(); roster = info.roster;
      let current = origin?.conversationMode === 'group' ? await api(null, '?id=' + encodeURIComponent(origin.id)) : null;
      if (!dialog.isConnected) return;
      dialog.replaceChildren();
      let saving = null, status = '', statusOk = false;
      const membersNow = () => current ? current.members : [origin?.agentId || 'agent'];
      const leadNow = () => current ? current.leadId : (origin?.agentId || 'agent');
      const nameCounts = new Map();
      for (const a of roster) nameCounts.set(a.name, (nameCounts.get(a.name) || 0) + 1);
      const search = roster.length > 6 ? h('input', { type: 'search', class: 'gc-search', placeholder: 'Find an agent by name', 'aria-label': 'Find an agent by name' }) : null;
      if (search) dialog.append(search);
      const inHead = h('div', { class: 'gc-sect-h' }), inList = h('div', { class: 'gc-sect-list', role: 'list', 'aria-label': 'Agents in this chat' });
      const outHead = h('div', { class: 'gc-sect-h' }), outList = h('div', { class: 'gc-sect-list', role: 'list', 'aria-label': 'Agents you can add' });
      const outEmpty = h('div', { class: 'gc-empty', role: 'status' });
      const inSect = h('div', { class: 'gc-sect in' }), outSect = h('div', { class: 'gc-sect out' });
      inSect.append(inHead, inList); outSect.append(outHead, outList, outEmpty);
      dialog.append(inSect, outSect);
      const hint = h('p', { class: 'gc-hint' }); dialog.append(hint);
      const errors = h('p', { role: 'alert' }); dialog.append(errors);
      const footer = h('div', { class: 'gc-picker-footer' }), delta = h('span', { class: 'gc-delta', 'aria-live': 'polite' });
      const done = button('DONE', close); done.classList.add('primary', 'refit-primary');
      footer.append(delta, done); dialog.append(footer);
      async function setLead(agentId) {
        if (saving || !current || !current.members.includes(agentId) || current.leadId === agentId) return;
        saving = { id: agentId, action: 'lead' }; status = 'Changing lead…'; statusOk = false; errors.textContent = ''; render();
        try {
          const result = await api({ op: 'configure', id: current.id, revision: current.revision, leadId: agentId });
          if (result.leadId !== agentId) throw new Error('Lead change was not confirmed. Reopen the group and try again.');
          current = result; adopt(current); save();
          if (active?.id === current.id) { group = current; lastPaint = ''; paint(); }
          status = name(agentId) + ' leads · saved'; statusOk = true;
        } catch (e) { errors.textContent = e.message || String(e); status = ''; }
        finally { saving = null; if (dialog.isConnected) render(); }
      }
      async function change(agentId, add) {
        if (saving) return;
        saving = { id: agentId, action: add ? 'add' : 'remove' }; errors.textContent = ''; status = (add ? 'adding ' : 'removing ') + name(agentId) + '…'; statusOk = false; render();
        try {
          if (!current) current = await startGroup(origin, [agentId]);
          else {
            current = add ? await api({ op: 'invite', id: current.id, agentId }) : await configureMembers(current.id, ids => ids.filter(id => id !== agentId));
            adopt(current); save();
            if (active?.id === current.id) { group = current; lastPaint = ''; paint(); }
          }
          status = name(agentId) + (add ? ' joined · saved' : ' left · saved'); statusOk = true;
        } catch (e) { errors.textContent = e.message || String(e); status = ''; }
        finally { saving = null; if (dialog.isConnected) render(); }
      }
      function row(a, inChat) {
        // NO SENTENCES UNDER TILES (walk 10-14 #9): portrait + name; the agent's description is the row's hover tip
        const about = describe(a.id), label = name(a.id) + (nameCounts.get(a.name) > 1 ? ' (' + a.id + ')' : '');
        const r = h('div', { class: 'gc-row' + (inChat ? ' in' : ''), role: 'listitem', 'data-agent-name': label.toLowerCase(), ...(about ? { title: about, 'aria-description': about } : {}) });
        const who = h('span', { class: 'gc-nm', title: label }, label);
        const color = colorOf(a.id); if (color) who.style.color = color;
        const pending = saving?.id === a.id ? saving.action : '';
        r.append(portrait(a), who);
        if (inChat && a.id === leadNow()) { r.append(h('span', { class: 'gc-lead', 'data-tip': 'Answers by default and compares replies when asked' }, 'lead')); return r; }
        if (inChat && current) {
          const promote = button(pending === 'lead' ? 'SAVING…' : 'MAKE LEAD', () => setLead(a.id));
          promote.classList.add('gc-set-lead');
          promote.setAttribute('aria-label', 'Make ' + label + ' the lead');
          promote.setAttribute('data-tip', 'Let ' + name(a.id) + ' handle default replies, comparisons and station tools');
          if (saving) promote.setAttribute('disabled', '');
          r.append(promote);
        }
        const b = inChat ? button(pending === 'remove' ? 'REMOVING…' : 'REMOVE', () => change(a.id, false)) : button(pending === 'add' ? 'ADDING…' : '+ ADD', () => change(a.id, true));
        if (inChat) b.classList.add('danger');
        b.setAttribute('aria-label', (inChat ? 'Remove ' : 'Add ') + label + (inChat ? ' from this chat' : ' to this chat'));
        if (saving) b.setAttribute('disabled', '');
        r.append(b); return r;
      }
      function render(event) {
        const q = (search?.value || '').trim().toLowerCase();
        // A keystroke filters existing portraits. Only a change to the roster or a pending action rebuilds them.
        if (event?.type !== 'input') {
          const chosen = new Set(membersNow());
          inList.replaceChildren(...roster.filter(a => chosen.has(a.id)).map(a => row(a, true)));
          outList.replaceChildren(...roster.filter(a => !chosen.has(a.id)).map(a => row(a, false)));
        }
        function filter(list, head, title) {
          let count = 0;
          for (const r of list.children) {
            r.hidden = !!q && !r.dataset.agentName.includes(q);
            if (!r.hidden) count++;
          }
          const total = list.children.length;
          head.replaceChildren(title, h('b', {}, count === total ? String(count) : count + ' of ' + total));
          return count > 0;
        }
        // Searching only one list should give it the whole window, including on short screens.
        const hasMembers = filter(inList, inHead, 'In this chat '), canAdd = filter(outList, outHead, 'Add to this chat ');
        inSect.hidden = !hasMembers;
        inSect.classList.toggle('solo', !canAdd);
        outHead.hidden = outList.hidden = !canAdd;
        outSect.hidden = !!q && hasMembers && !canAdd;
        outEmpty.replaceChildren();
        if (q && !hasMembers && !canAdd) outEmpty.append('No matching agents. Try another name or clear the search.');
        else if (!outList.children.length) outEmpty.append('Your whole crew is already in this chat. Recruit more under CREW.');
        hint.replaceChildren('Talk to one agent with ', h('b', {}, '@name'), '. Members see chat history and shared files.');
        if (current?.projectRoot || (!isGeneral(origin) && origin?.projectRoot)) hint.append(' Project folder access follows each agent’s permissions.');
        if (current) shown = current.members.join('\n') + '|' + current.leadId;
        delta.textContent = status || (current ? '' : '+ ADD starts a group chat');
        delta.classList.toggle('ok', statusOk);
      }
      let shown = '';
      pickerRepaint = g => { const k = g.members.join('\n') + '|' + g.leadId; current = g; if (!saving && k !== shown) render(); };
      if (search) search.addEventListener('input', render);
      render();
      const win = dialog.closest ? dialog.closest('.term') : null;
      if (win && typeof win._fitDockedSheet === 'function') win._fitDockedSheet();   // the dock re-seats it to hold its floors
    } catch (e) {
      if (!dialog.isConnected) return;
      dialog.replaceChildren(h('p', { role: 'alert' }, e.message || String(e)), button('RETRY', () => { close(); return picker(true); }), button('CANCEL', close));
    }
  }
  /* SLASH COMMANDS IN A GROUP (0.17 sweep B1). A group hides the one-agent transcript, so a command that answers there did its
     work, or refused, where nobody could see it. EVERY built-in command is decided here, by its name:
       true = it runs, its effect shows in a group (a chat opens, the message box fills, the work stops);
       { bare } = it runs with words after it; without them the sentence is said;
       false = it belongs to a chat with one agent; a sentence = refused, and what to do here instead.
     A refusal is said on the group's own line and the typed text stays in the box. A command nobody decided is refused.
     test/group-page.test.js holds this list against sidecar/slash.js and chat.js. */
  const SLASH = Object.freeze({
    new: true, clear: true, branch: true, stop: true, copy: true,
    title: { bare: 'Type the new name after /title.' },
    resume: { bare: 'Type the name of a chat after /resume, or pick it under its agent in CREW.' },
    background: { bare: 'Type the work after /background. It starts in a chat of its own.' },
    blueprint: { bare: 'Type the name of a blueprint after /blueprint.' },
    yolo: 'Nothing changed. Access is set for each agent, in SYSTEM › SETTINGS › PERMISSIONS.',
    model: 'Each agent has its own model. Change it in the agent’s CONFIG › MODEL.',
    reasoning: 'Each agent has its own model and effort. Change them in the agent’s CONFIG › MODEL.',
    fast: 'Each agent has its own model and effort. Change them in the agent’s CONFIG › MODEL.',
    personality: 'Each agent has its own personality. Change it in the agent’s CONFIG › PERSONALITY.',
    queue: 'Just send the message: it waits its turn while the agents work.',
    steer: 'Just send the message: @name reaches one agent.',
    retry: 'A reply that did not finish has its own RETRY key in this chat.',
    history: 'The whole conversation is in this chat: scroll up.',
    help: 'Type / to see the commands.',
    goal: false, subgoal: false, loop: false, undo: false, compress: false, status: false, usage: false, save: false, agents: false,
    whoami: false, insights: false, voice: false, tools: false, skills: false, memory: false, bundles: false, cron: false, routine: false,
    away: false, suggestions: false, 'reload-mcp': false, 'reload-skills': false, debug: false, version: false
  });
  const slashRule = cmd => Object.prototype.hasOwnProperty.call(SLASH, cmd) ? SLASH[cmd] : undefined;
  // chat.js runSlash asks before anything runs: true = said or done here, false = run it
  function slash(item, raw) {
    if (active?.conversationMode !== 'group' || item.source === 'recipe' || item.source === 'skill') return false;   // those two fill the message box
    if (item.source === 'user') return say('Your own commands work in a chat with one agent.');
    const words = String(raw || '').trim().replace(/^\/\S+\s*/, ''), rule = slashRule(item.name);
    if (item.name === 'stop' && !isBusy()) return say('Nothing is running to stop.');   // stop-all would pause an idle group
    if (rule === true || (rule && rule.bare && words)) {
      say('');
      if (item.name !== 'title') return false;
      retitle(active.id, words, raw); return true;
    }
    return say(typeof rule === 'string' ? rule : rule ? rule.bare : '/' + item.name + ' works in a chat with one agent, not in a group.');
  }
  async function retitle(id, title, raw) {
    try {
      const control = typeof App !== 'undefined' && App.sessionControl;   // the rail's rename: this group's rename() first, then the rail, the title and the save
      if (!(control && control.rename ? await control.rename(id, title) : await rename(id, title))) throw new Error('The name was not changed.');
      const box = $('chat-input');
      if (active?.id === id && box && box.value === raw) { box.value = ''; box.dispatchEvent?.(new Event('input')); }
    } catch (e) { if (active?.id === id) showError(e); }
  }
  /* A GROUP'S EXPORT (0.17 sweep B9) is the group's own record: every message with who said it. The station's transcript of
     this id holds only its agents' runs, so the export made from it left out the person's words and every name. */
  async function exportBundle(id, format) {
    const g = await api(null, '?id=' + encodeURIComponent(id));
    const rows = g.messages.map(m => ({ role: m.author === 'user' ? 'user' : 'assistant', ...(m.author === 'user' ? {} : { speaker: name(m.author) }),
      content: m.author === 'user' || typeof Fork === 'undefined' ? m.content : Fork.readable(m.content) }));
    return Workstreams.exportConversation(id, format, { rows, ...(g.earlier ? { partial: true, note: earlierLine(g) } : {}) });
  }
  async function rename(id, title) { const state = await api(null, '?id=' + encodeURIComponent(id)); await api({ op: 'configure', id, revision: state.revision, title }); return true; }
  // a group the backend already lost is already gone: deleting or archiving it must still finish on this side
  const goneOk = e => { if (!/not found/i.test(e.message || '')) throw e; };
  async function remove(id) {
    await api({ op: 'control', id, action: 'delete' }).catch(goneOk);
    states.delete(id); aims.delete(id); unconfirmed.delete(id); mentionDrafts.delete(id);
  }
  async function pause(id) { await api({ op: 'control', id, action: 'pause' }).catch(goneOk); }
  return { bind, namesOf, aimOf, aimAt, refreshRecipients() { if (active?.conversationMode === 'group' && $('gc-recipients')) recipientLabel(); }, sendText, order, reaim, unsure, keyOf, slash, slashRule, slashRules: () => SLASH, say, crewChanged, exportBundle, discover, rename, remove, pause, isBusy, stop, mentionKey, mentionTargets, startWith, stateOf, attentionIds, membersOf: id => membersById.get(id) || null, addAgents, drainAfterRun };
})();
