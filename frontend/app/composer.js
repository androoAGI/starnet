/* STARNET - composer.js : WORDS AND FILES BELONG TO THE CHAT THEY WERE PUT IN.

   COMMS has one message box on screen and many chats. Each chat owns a box here (its unsent text and its staged files), and
   opening a chat puts its box on screen (Chat.load calls show). A file belongs to a chat and to that chat's agent from the
   moment it is added: it is stored for that agent and lands in that chat's box, however long reading and uploading it takes
   and whatever is on screen by then. Nothing here is ever offered to another chat.

   The box ON SCREEN is the page's own: the textarea's value and chat.js's staged list, reached through the view Chat.init
   connects. `boxes` holds every other chat's, and is only current for a chat that is off screen.
   What has not gone is a DRAFT, saved with the station on the chat's own record (file, touched) and back in its box when
   StarNet opens again. What you sent in a chat is kept beside it for ↑ (`lines`), in memory only. */
'use strict';

const Composer = (() => {
  const boxes = new Map();         // chat id -> { text, files } while that chat is off screen
  const lines = new Map(), MAX_LINES = 100;   // chat id -> { list, at }: the messages sent there, and the one ↑ brought back
  let view = null, shown = null;   // the screen, and the id of the chat whose box is on it
  let take = null, spoken = '';    // where the mic was opened last, and what dictation shows in that chat's box while you talk: the finished words take its place
  const asked = [];                // { id, text, unsent }: commands the station is still answering, and the chat each was given in
  const answers = new Map();       // chat id -> { question, text }: what stands in the box of that question (taskconversation.js), not sent yet
  const opened = new Map();        // chat id -> { at, parts, text, files }: what its box was given back when StarNet opened (given), until its history has been read

  const box = id => { if (!boxes.has(id)) boxes.set(id, { text: '', files: [] }); return boxes.get(id); };
  const files = id => id === shown && view ? view.files() : box(id).files;
  const held = id => id === shown ? { text: view.input.value, files: view.files() } : boxes.get(id) || { text: '', files: [] };
  const empty = b => !b.text.trim() && !b.files.length;
  const textOf = parts => parts.map(p => p.text).filter(s => s.trim()).join('\n');
  const chat = id => typeof Workstreams !== 'undefined' ? Workstreams.get(id) : null;
  const tell = (text, id) => { if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(text, 'warn', undefined, id ? { go: { ws: id } } : undefined); };
  // A group may change leads between uploads. Only the composer's own upload and draft restore
  // paths can name an owner. Never take a workspace from a property on a message's file ref.
  const uploads = new WeakMap();
  function attachmentOwner(ref) {
    const source = uploads.get(ref);
    return source && source.path === ref.path ? source.agent : '';
  }
  function hasAttachments(id) {
    return held(id).files.some(f => f.status === 'uploading' || (f.status === 'ready' && f.ref));
  }
  const entry = (ref, agent) => ({ name: ref.name, kind: ref.kind, agent: attachmentOwner(ref) || agent, localUrl: null, status: 'ready', ref });
  function restoredFile(ref, agent, owners) {
    // Only a saved attachment may cross workspaces. Older drafts used the chat's agent.
    const match = typeof ref.path === 'string' && /^\.attachments\/([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})\.[a-z0-9]{1,8}$/.exec(ref.path);
    if (match && match[1] === ref.id) {
      const saved = owners?.[ref.path];
      const owner = typeof saved === 'string' && /^[\w-]{1,64}$/.test(saved) ? saved : agent;
      uploads.set(ref, { path: ref.path, agent: owner });
    }
    return entry(ref, agent);
  }
  const freePreview = f => { if (f.localUrl) { try { URL.revokeObjectURL(f.localUrl); } catch (_) {} f.localUrl = ''; } };

  /* view = { input, agent(), files() -> the staged list, set(list) puts another list on screen, changed() after the text moved,
     say(text) sends spoken words in the chat on screen -> false when they did not go, waiting(id) -> [{ text, files }] messages of
     that chat waiting their turn (`to`: whom of a group one is for), held(id) -> a STOP is giving some back there, note(text) a station line in the chat on screen }.
     COMMS connects again on every entry (a reconnect too: leave first). A chat the station no longer has takes its box with it. */
  function connect(next) {
    view = next; shown = null;
    for (const kept of [boxes, lines, opened, answers]) for (const id of [...kept.keys()]) if (!chat(id)) kept.delete(id);
    const parts = w => w.draft && Array.isArray(w.draft.parts) ? w.draft.parts : [], own = w => parts(w).filter(p => !p.question);
    for (const w of Workstreams.all()) for (const p of parts(w)) if (p.question && !answers.has(w.id)) answers.set(w.id, { question: p.question, text: String(p.text || '') });
    for (const w of Workstreams.all()) if (own(w).length && empty(held(w.id)) && !asked.some(a => a.id === w.id)) reopen(w.id, w.draft.at, own(w).map(p => (
      { text: String(p.text || ''), asked: p.asked, files: (p.files || []).map(ref => restoredFile(ref, w.agentId, p.uploadOwners)).concat((p.again || []).map(name => ({ name: 'Attach again: ' + name, lost: name, kind: 'file', localUrl: null, status: 'error', ref: null }))), to: p.to, key: p.key })));
    view.set([]);
    // another chat is about to open: a dictated message that was entered here and still waits for its last words goes first (voice.js)
    Workstreams.watchUnsent(holds, file, () => { if (typeof Voice !== 'undefined' && Voice.takeNow) Voice.takeNow(); });
  }
  // COMMS starts over on this page: what is on screen is put away, and what waited its turn is back in its own chat's box, so nothing is lost
  function leave() {
    if (!view) return;
    keep(); shown = null;
    for (const w of Workstreams.all()) { const parts = queue(w.id); if (parts.length) reopen(w.id, Date.now(), parts.concat(held(w.id))); }
  }
  // parts = the messages that waited their turn, then what was in the box: they are one unsent text now
  // to = whom of a group a part is for (group-chat.js): the box is for whom the last of them was
  const lastOf = parts => parts.filter(p => !empty(p)).pop() || parts[parts.length - 1];
  function reopen(id, at, parts) {
    const text = textOf(parts), files = parts.flatMap(p => p.files), to = lastOf(parts).to;
    if (to) GroupChat.aimAt(id, to, text);
    boxes.set(id, { text, files }); opened.set(id, { at, parts, text, files: files.slice() });
  }
  // …as long as the box holds exactly that: once you go on from it, it is a box like any other
  function given(id) {
    const o = opened.get(id), b = held(id);
    if (o && (b.text !== o.text || b.files.length !== o.files.length || b.files.some(f => !o.files.includes(f)))) opened.delete(id);
    return opened.get(id);
  }
  /* A chat with something back in its box is open and its history has been read. StarNet can die between a send and the save after
     it: a part the chat shows as said since the draft was saved has gone, and leaves the box. Then what waited there is explained:
     a message was not sent; a command the station was given may have been carried out, so that is not said of one. */
  function arrived(ws, group) {   // group = the group as the station has it: which of its messages came from here, and the files they brought
    const o = ws.id === shown && given(ws.id);
    if (!o) return;
    opened.delete(ws.id);
    const left = o.parts.filter(p => !went(ws, p, o.at, group)), waited = left.filter(p => p !== o.parts[o.parts.length - 1]), n = waited.filter(p => !p.asked).length;
    if (!left.includes(lastOf(o.parts)) && typeof GroupChat !== 'undefined') GroupChat.aimAt(ws.id, null);
    if (left.length < o.parts.length) { view.input.value = textOf(left); view.set(left.flatMap(p => p.files)); view.changed(); }
    if (n) view.note(n === 1 ? 'Your message was not sent — it is back in the message box.' : 'Your ' + n + ' messages were not sent — they are back in the message box.');
    if (waited.length > n) view.note('StarNet closed before your command was answered — it is back in the message box.');
    touched(true);
  }
  /* A MESSAGE THAT NEVER LEFT. A chat shows a message as you press Enter and keeps it, and asks the station for the run a moment later. When
     StarNet was closed in that moment it stood there like any other, while nobody had it and nobody worked on it. So the last message
     of a chat that is opened, if the station gave it no place, is asked about: a run in this chat, a record of one, a row written
     since. Only a station that answers and has none of them lets it go back into the box; it is never sent by itself. A page that was
     only reloaded may still have it on its way to the station (another window too), so it is asked HEARD_AFTER ms after it was written. */
  const HEARD_AFTER = 20000, HEARD_AGAIN = [2000, 5000, 15000, 40000, 60000], hearings = new Set();
  function lastSaid(ws, busy) {   // busy: also while the station is asked for it
    const m = ws.conversationMode === 'group' || Workstreams.get(ws.id) !== ws || !busy && Channels.isBusy(ws.id) ? null : (ws.history || []).findLast(r => r && !r.sys);
    return m && m.role === 'user' && m.turnId && m.turnAt > 0 && !m.rowId && !m.sourceRunId && !TurnMerge.stationSent(m) && !TurnKinds.goalOf(m) ? m : null;
  }
  async function stationHas(ws, m) {   // true, false, or null when it could not say
    const agent = encodeURIComponent(ws.agentId || 'agent'), id = encodeURIComponent(ws.id), ask = url => Harness.api.get(url);
    try {
      const now = await ask('/api/state/snapshot');   // first: a run that ends while the rest is asked has written its rows by then
      const cut = await ask('/api/run-recoveries?limit=100&streamId=' + id), done = await ask('/api/runs?agent=' + agent + '&limit=100&since=' + m.turnAt), said = await ask('/api/transcript?agent=' + agent + '&stream=' + id + '&limit=50');
      if (![now?.runs, cut?.recoveries, done?.runs, said?.turns].every(Array.isArray)) return null;
      return now.runs.some(r => r.streamId === ws.id) || cut.recoveries.some(r => r.streamId === ws.id && !(r.startedAt < m.turnAt)) || done.runs.some(r => r.streamId === ws.id)
        || said.turns.some(t => t.turnId === m.turnId || !(t.ts < m.turnAt));
    } catch (_) { return null; }
  }
  async function unheard(ws, tries = 0) {
    if (!tries && hearings.has(ws.id)) return;   // it is being asked about
    hearings.delete(ws.id);
    const m = lastSaid(ws);
    if (!m) return;
    hearings.add(ws.id);
    const later = ms => { setTimeout(() => unheard(ws, tries + 1), ms); }, early = m.turnAt + HEARD_AFTER - Date.now();
    if (early > 0) return later(Math.min(early, HEARD_AFTER));
    const has = await stationHas(ws, m), still = lastSaid(ws);
    if (has === null && tries < HEARD_AGAIN.length) return later(HEARD_AGAIN[tries]);
    hearings.delete(ws.id);
    if (has !== false || !still || still.turnId !== m.turnId) return;
    ws.history.splice(ws.history.indexOf(still), 1);
    if (ws.id === shown) view.redraw();
    back(ws.id, String((m.typedText != null ? m.typedText : m.content) || ''), m.attachments);
    if (ws.id === shown) view.note('Your message was not sent — it is back in the message box.');
    touched(true);
  }
  function went(ws, part, at, group) {   // (what was said is compared as the save holds it: without its keys, whoever took them out)
    const words = s => Workstreams.cutKeys(String(s || '').replace(/^\[steering\] /, '')).replace(/\[redacted-[a-z-]+\]/g, Workstreams.KEY_GONE).replace(/\s+/g, ' ').trim(), text = words(part.text);
    if (group && part.key && group.messages.some(m => m.key === part.key)) return true;
    // a group's message that is files alone has words of its own there (group-chat.js), and names them by its own ids
    const has = (m, ref) => (m.attachments || []).some(a => a.path === ref.path) || !!group && (group.artifacts || []).some(a => a.attachmentKey === ref.id && (m.artifactIds || []).includes(a.id));
    return SteeringMessage.displayRows(ws.history).some(m => m.role !== 'assistant' && m.ts >= at && (text ? words(m.content) === text : (group || !words(m.content)) && part.files.some(f => f.ref && has(m, f.ref))));
  }
  const queue = id => view.waiting(id).map(m => ({ text: m.text, to: m.to, files: m.files.map(f => f.path ? entry(f, (chat(id) || {}).agentId) : f) }));
  /* The box of a question asked in this chat: text = what stands in it now ('' = answered, skipped, asked no more), left out = what it held.
     Words typed under one question are never another's. */
  function answering(id, question, text) {
    const kept = answers.get(id);
    if (text === undefined) return kept && kept.question === question ? kept.text : '';
    if (text) answers.set(id, { question, text }); else if (!answers.delete(id)) return '';
    touched(); return text;
  }
  /* THE DRAFT of a chat: { at, parts: [{ text, files, again, asked, to, key, question }] }, one part for the words under a question, one for each message waiting its turn, one for a
     command the station is still answering (asked), and the box last. files = refs the station stores; again = names of files it
     never got (reading or uploading one ends with the page); to = whom of a group the words are for, key = the group was asked to take them and has not answered. The station save asks for it (Workstreams.serialize), so a draft is
     exactly as old as the save it is in; one you have not opened since stays as it was, with its age.
     A save is plain text: a key in the words is cut out of it and says so (Workstreams.cutKeys). In the box it stays as it is. */
  function draftOf(id) {
    const o = given(id), under = answers.get(id), parts = (under ? [{ text: under.text, files: [], question: under.question }] : []).concat(queue(id), asked.filter(a => a.id === id && a.text).map(a => ({ text: a.text, files: [], asked: !a.unsent })), o ? o.parts : held(id));
    const last = parts[parts.length - 1];
    return parts.every(empty) ? null : parts.map((p, i) => {
      const files = p.files.filter(f => f.ref).map(f => f.ref);
      const part = { text: Workstreams.cutKeys(p.text), files, again: p.files.filter(f => !f.ref).map(f => f.lost || f.name) };
      const owners = files.filter(attachmentOwner).map(ref => [ref.path, attachmentOwner(ref)]);
      if (owners.length) part.uploadOwners = Object.fromEntries(owners);
      if (p.asked) part.asked = true;
      if (p.question) part.question = p.question;
      if (p.to) part.to = p.to;
      const key = typeof GroupChat !== 'undefined' && !empty(p) && GroupChat.keyOf?.(id, p.text) || p.key;
      if (key) part.key = key;
      if (i === parts.length - 1 && !empty(last) && typeof GroupChat !== 'undefined') {
        const to = GroupChat.aimOf(id, part.text);
        if (to) part.to = to; else delete part.to;
      }
      return part;
    });
  }
  const changed = w => JSON.stringify(draftOf(w.id)) !== JSON.stringify(w.draft ? w.draft.parts : null);
  function file() {
    for (const w of Workstreams.all()) if (changed(w)) { const parts = draftOf(w.id); if (parts) w.draft = { at: Date.now(), parts }; else delete w.draft; }
  }
  /* The box or the queue moved: the station is saved with it once you stop typing for PAUSE ms (every LONGEST ms while you go on),
     and at once (now) when something was sent, taken out, attached or queued. Nothing is saved when nothing changed. */
  const PAUSE = 2000, LONGEST = 20000;
  let timer = 0, since = 0, soon = false;
  function touched(now) {
    if (!view) return;
    given(shown);
    if (soon) return;
    const at = Date.now();
    if (!timer) since = at;
    soon = !!now; clearTimeout(timer);
    timer = setTimeout(save, now ? 0 : Math.max(0, Math.min(PAUSE, since + LONGEST - at)));
  }
  function save() {
    clearTimeout(timer); timer = 0; soon = false;
    const on = view && typeof App !== 'undefined' ? Workstreams.all().filter(leaving) : [];   // a message on its way that no save holds yet: it is not in the box any more
    if (view && typeof App !== 'undefined' && (on.length || Workstreams.all().some(changed))) App.persist();
    for (const w of on) saved.add(lastSaid(w, true).turnId);
  }
  const saved = new Set(), leaving = w => { const m = lastSaid(w, true); return !!m && !saved.has(m.turnId); };
  // the page may be going away: the last words go into the save CloudSave sends as it does (this runs before its own listeners)
  if (typeof window !== 'undefined' && window.addEventListener) for (const type of ['pagehide', 'visibilitychange']) window.addEventListener(type, () => { if (type === 'pagehide' || document.hidden) save(); }, true);

  /* Does this chat hold anything of yours that has not gone: words, files, a message waiting its turn, a command the station is
     answering, words still being heard? Then it is not a blank one, and it stays with the agent it is with. */
  function holds(id) {
    const b = held(id);
    return !!(!empty(b) || queue(id).length || view.held(id) || asked.some(a => a.id === id)
      || take && take.id === id && Voice.isListening() || typeof VoiceLive !== 'undefined' && VoiceLive.isActive() && VoiceLive.boundSessionId() === id);
  }
  // the station was given a command (text) in this chat -> call it once it has answered. `unsent`: words that have not gone anywhere
  // yet (a dictated setup answer waiting for its last ones): after a restart they are a message that was not sent
  function asking(id, text, unsent) { const a = { id, text, unsent }; asked.push(a); return () => { asked.splice(asked.indexOf(a), 1); touched(true); }; }
  function keep() {
    if (!view || !shown) return;
    for (const f of view.files()) if (!f.agent) f.agent = (chat(shown) || {}).agentId;   // one that came back from the queue
    boxes.set(shown, held(shown));
  }
  function show(ws) {
    const id = (ws && ws.id) || null;
    if (!view || id === shown) return;
    keep();
    const b = id ? box(id) : { text: '', files: [] };
    shown = id;
    view.input.value = b.text; view.set(b.files); view.changed();
  }
  // words and files go into a chat's box, ahead of what is there (after it: what you said follows what you had typed)
  function put(id, text, more, after) {
    const join = was => (after ? [was, text] : [text, was]).filter(s => s && s.trim()).join('\n');
    if (id !== shown || !view) { const b = box(id); b.text = join(b.text); b.files = more.concat(b.files); touched(true); return; }
    view.input.value = join(view.input.value); view.set(more.concat(view.files())); view.changed();
  }
  /* A message, answer or command that did not go is back in the box of the chat it was written in, with its files (the refs a
     message carries, or their chips), ahead of what was typed there since. If you have opened another chat, a notice says so and
     opens it. unsure = the station was asked and its answer got lost: it may have arrived. */
  function back(id, text, refs, unsure) {
    const ws = chat(id);
    if (!ws) return;   // deleted meanwhile
    put(id, text, (refs || []).map(ref => ref.status ? ref : entry(ref, ws.agentId)));
    if (id !== shown) tell((unsure ? 'It is not certain that your message arrived — it is back' : 'Your message was not sent — it is back') + ' in the message box of “' + nameOf(ws) + '”.', id);
  }
  // the files of a message that could not be uploaded -> why it is not sent ('' = they are all there)
  function missing(files) {
    const lost = files.filter(f => f.status === 'error');
    return !lost.length ? '' : 'Your message was not sent: ' + (lost.length === 1 ? '“' + (lost[0].lost || lost[0].name) + '” could not be attached. Attach it again or take it out, then send.'
      : lost.length + ' files could not be attached. Attach them again or take them out, then send.');
  }
  const nameOf = ws => (typeof App !== 'undefined' && App.sessionDisplayName && App.sessionDisplayName(ws)) || Workstreams.titleOf(ws);
  /* DICTATION. The words are worked out for a second or two after you stop talking: they go to the chat the mic was started in
     (listen -> its id). If it is on screen they are sent there; else they wait in its box, and a notice opens it. -> true when
     they were sent. */
  function listen() { spoken = ''; return (take = home()); }
  function heard(id, text) {
    if (id === shown && view.say(text)) return true;
    const ws = chat(id);
    if (!ws) { tell('What you said was not sent: its chat was deleted.'); return false; }
    if (id !== shown && spoken && box(id).text === spoken) box(id).text = '';   // what was shown of it when you left
    put(id, text, [], true);
    if (id !== shown) tell('What you said is in the message box of “' + nameOf(ws) + '”, not sent yet.', id);
    return false;
  }
  function hearing(text) { spoken = text; }
  // General is never made a group: a new one opens beside it, and the box goes along with the conversation
  function move(from, to) {
    keep();
    const b = box(from);
    boxes.set(from, { text: '', files: [] });
    if (from === shown) { view.input.value = ''; view.set([]); view.changed(); }
    put(to, b.text, b.files);
  }
  // what was sent leaves its chat's box, on screen or not. Words typed (also right behind it) and files added since stay.
  function sent(id, text, refs) {
    const left = files(id).filter(f => f.status === 'uploading' || (f.ref && !refs.includes(f.ref)));
    files(id).forEach(f => { if (!left.includes(f)) freePreview(f); });
    const rest = was => text && was.trimStart().startsWith(text) ? was.trimStart().slice(text.length).trimStart() : was.trim() ? was : '';
    if (id !== shown) { const b = box(id); b.files = left; b.text = rest(b.text); touched(true); return; }
    const now = rest(view.input.value);
    if (now !== view.input.value) view.input.value = now;
    view.set(left); view.changed();
  }
  /* ↑ AND ↓ walk the messages sent in the chat on screen. Only an empty box starts, and only a line that is still exactly as it
     was sent is walked on from: words you typed or changed are never replaced. */
  function remember(text, id = shown) {
    if (!text || !id) return;
    if (!lines.has(id)) lines.set(id, { list: [], at: -1 });
    const s = lines.get(id);
    if (s.list[s.list.length - 1] !== text) s.list.push(text);
    if (s.list.length > MAX_LINES) s.list.shift();
    s.at = -1;
  }
  // back (-1) or on (1) -> true when the key did that
  function recall(step) {
    const s = lines.get(shown), on = !!s && s.at >= 0 && view.input.value === s.list[s.at];
    if (!s || !on && (step > 0 || view.input.value)) return false;
    s.at = on ? Math.max(0, s.at + step) : s.list.length - 1;
    const text = s.list[s.at] || '';   // on from the last one: the empty box again
    view.input.value = text; view.changed(); view.input.setSelectionRange(text.length, text.length);
    return true;
  }
  // its chat was deleted: what waited in the box goes too (and `more`, the uploads of its queued messages), never into the chat that opens next
  function drop(id, more) {
    const agent = id === shown ? view.agent() : '';
    for (const f of files(id).concat(more || [])) { f.gone = true; freePreview(f); prune(f.ref, f.agent || agent); }
    boxes.delete(id); lines.delete(id); opened.delete(id);
    if (id !== shown) return;
    shown = null; view.input.value = ''; view.set([]); view.changed();
  }

  /* ---------- FILES ----------
     Each is uploaded at once (POST /api/attachments stores it in the agent's own folder) and only its ref travels with a
     message; the station turns it back into an image or text when the run starts. */
  const MAX_BYTES = 8 * 1024 * 1024;
  const IMAGE_EXT = { png: 1, jpg: 1, jpeg: 1, gif: 1, webp: 1 };   // types the model can actually SEE as images
  const VIDEO_EXT = { mp4: 1, mov: 1, webm: 1, m4v: 1, mkv: 1, avi: 1, ogv: 1 };
  const extOf = f => String((f && f.name) || '').split('.').pop().toLowerCase(), typeOf = f => String((f && f.type) || '');
  const kindOf = f => IMAGE_EXT[extOf(f)] || /^image\/(png|jpeg|gif|webp)$/.test(typeOf(f)) ? 'image' : 'file';
  const isVideo = f => /^video\//.test(typeOf(f)) || !!VIDEO_EXT[extOf(f)];

  // the chat and agent on screen now: a file keeps this from the moment it is added (or the file picker opened)
  function home() { return view && { id: shown, agent: view.agent() }; }
  function attach(list, to) {
    const at = to || home();
    for (const f of Array.from(list || [])) {
      if (!f) continue;
      const big = f.size > MAX_BYTES, video = isVideo(f);
      if (big && !video) { tell('“' + f.name + '” is too large to attach (max 8MB)'); continue; }
      if (!big) stage(f, at);
      if (!video) continue;
      // even an over-limit video still contributes SIGHT: its frames are small JPEGs and attach fine
      if (big) tell('“' + f.name + '” is over 8MB — attaching still frames only');
      videoFrames(f, 3).then(frames => {
        if (!frames.length && big) tell('could not decode “' + f.name + '” for frames');
        for (const frame of frames) stage(frame, at);
      });
    }
  }
  // one file: its chip shows at once (a local thumbnail for an image) and the upload follows. `p` lets a send wait for it.
  function stage(file, at) {
    if (at.id && !chat(at.id)) return;   // its chat was deleted while a video was read
    const kind = kindOf(file);
    const f = { name: file.name || 'file', kind, agent: at.agent, localUrl: kind === 'image' ? URL.createObjectURL(file) : '', status: 'uploading', ref: null, p: null };
    const list = files(at.id), again = list.findIndex(x => x.lost === f.name || (x.status === 'error' && x.name === f.name));
    if (again >= 0) freePreview(list.splice(again, 1)[0]);   // it is attached again
    list.push(f);
    f.p = upload(file, at.agent).then(ref => {
      if (f.gone) return prune(ref, at.agent);   // taken out, or its chat deleted, while it uploaded
      uploads.set(ref, { path: ref.path, agent: at.agent });
      f.status = 'ready'; f.ref = ref;
    }, () => {
      f.status = 'error';
      if (!f.gone) tell('could not attach “' + f.name + '”');
    }).then(() => view.set(view.files()));
    view.set(view.files());
  }
  function readAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ''));
      fr.onerror = () => reject(new Error('read failed'));
      fr.readAsDataURL(file);
    });
  }
  async function upload(file, agent) {
    const r = await Harness.api.post('/api/attachments', { agent, name: file.name || 'file', dataUrl: await readAsDataUrl(file) }, { timeoutMs: 300000 });
    if (!r.ok) throw new Error('upload refused (' + r.code + ')');
    return { id: r.j.id, name: r.j.name, path: r.j.path, mediaType: r.j.mediaType, kind: r.j.kind };
  }
  // best-effort: a file that was taken out does not stay in the agent's folder
  function prune(ref, agent) {
    agent = attachmentOwner(ref) || agent;
    if (ref && ref.path && agent) Harness.api.post('/api/attachments', { op: 'delete', agent, path: ref.path }).catch(() => {});
  }
  // VIDEO SIGHT: the model can't watch a video, but it CAN see stills. Decode the clip right here in the
  // browser (a <video> + canvas — no server dependency, no extra key) and pull a few spread-out frames as
  // JPEG images that ride along as ordinary image attachments. Resolves [] on any decode failure (codec the
  // browser can't play, corrupt file) — the video file itself still attaches, nothing breaks.
  function videoFrames(file, frameCount) {
    return new Promise(resolve => {
      const url = URL.createObjectURL(file);
      const v = document.createElement('video');
      const done = frames => { try { URL.revokeObjectURL(url); } catch (_) {} v.removeAttribute('src'); resolve(frames); };
      const bail = () => done([]);
      const timer = setTimeout(bail, 15000);   // a codec the browser can't decode must not hang the composer
      v.muted = true; v.preload = 'auto'; v.src = url;
      v.onerror = () => { clearTimeout(timer); bail(); };
      v.onloadedmetadata = async () => {
        try {
          let dur = Number(v.duration);
          // Chrome reports duration=Infinity for streamed/recorded webm (no duration header). The standard fix:
          // seek far past the end, wait for the clamp, and read the REAL duration back.
          if (!isFinite(dur)) {
            await new Promise((res) => { const t2 = setTimeout(res, 3000); v.onseeked = () => { clearTimeout(t2); res(); }; v.currentTime = 1e9; });
            dur = Number(v.duration);
          }
          if (!isFinite(dur) || dur <= 0 || !v.videoWidth || !v.videoHeight) { clearTimeout(timer); return bail(); }
          const n = Math.max(1, Math.min(frameCount || 3, 4));
          // spread through the clip, skipping the very edges (black lead-ins / end cards)
          const times = n === 1 ? [dur / 2] : Array.from({ length: n }, (_, i) => dur * (0.1 + 0.8 * i / (n - 1)));
          const scale = Math.min(1, 960 / Math.max(v.videoWidth, v.videoHeight));   // cap frame size; vision needs no 4K
          const c = document.createElement('canvas');
          c.width = Math.max(1, Math.round(v.videoWidth * scale));
          c.height = Math.max(1, Math.round(v.videoHeight * scale));
          const ctx = c.getContext('2d');
          const base = String(file.name || 'video').replace(/\.[a-z0-9]+$/i, '');
          const frames = [];
          for (let i = 0; i < times.length; i++) {
            await new Promise((res, rej) => { v.onseeked = res; v.onerror = rej; v.currentTime = times[i]; });
            ctx.drawImage(v, 0, 0, c.width, c.height);
            const blob = await new Promise(res => c.toBlob(res, 'image/jpeg', 0.8));
            if (blob && blob.size) frames.push(new File([blob], base + '-frame-' + (i + 1) + '.jpg', { type: 'image/jpeg' }));
          }
          clearTimeout(timer); done(frames);
        } catch (_) { clearTimeout(timer); bail(); }
      };
    });
  }

  return { connect, leave, show, arrived, unheard, touched, put, back, missing, isEmpty: id => empty(held(id)), asking, listen, heard, hearing, move, sent, remember, recall, answering, drop, home, attach, prune, attachmentOwner, hasAttachments };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Composer;
