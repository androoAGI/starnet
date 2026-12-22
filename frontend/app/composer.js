/* STARNET - composer.js : WORDS AND FILES BELONG TO THE CHAT THEY WERE PUT IN.

   COMMS has one message box on screen and many chats. Each chat owns a box here (its unsent text and its staged files), and
   opening a chat puts its box on screen (Chat.load calls show). A file belongs to a chat and to that chat's agent from the
   moment it is added: it is stored for that agent and lands in that chat's box, however long reading and uploading it takes
   and whatever is on screen by then. Nothing here is ever offered to another chat.

   The box ON SCREEN is the page's own: the textarea's value and chat.js's staged list, reached through the view Chat.init
   connects. `boxes` holds every other chat's, and is only current for a chat that is off screen.
   What you sent in a chat is kept beside it for ↑ (`lines`), in memory only. */
'use strict';

const Composer = (() => {
  const boxes = new Map();         // chat id -> { text, files } while that chat is off screen
  const lines = new Map(), MAX_LINES = 100;   // chat id -> { list, at }: the messages sent there, and the one ↑ brought back
  let view = null, shown = null;   // the screen, and the id of the chat whose box is on it
  let take = null, spoken = '';    // where the mic was opened last, and what dictation shows in the box while you talk: a preview, never a draft
  const asked = [];                // chats with a command the station is still answering

  const box = id => { if (!boxes.has(id)) boxes.set(id, { text: '', files: [] }); return boxes.get(id); };
  const files = id => id === shown && view ? view.files() : box(id).files;
  const chat = id => typeof Workstreams !== 'undefined' ? Workstreams.get(id) : null;
  const tell = (text, id) => { if (typeof StationUI !== 'undefined' && StationUI.notify) StationUI.notify(text, 'warn', undefined, id ? { go: { ws: id } } : undefined); };
  const freePreview = f => { if (f.localUrl) { try { URL.revokeObjectURL(f.localUrl); } catch (_) {} f.localUrl = ''; } };

  /* view = { input, agent(), files() -> the staged list, set(list) puts another list on screen, changed() after the text moved,
     say(text) sends spoken words in the chat on screen -> false when they did not go, waiting(id) -> messages of that chat not
     delivered yet }.
     COMMS connects again on every entry (a reconnect too): what was on screen is put away first, so nothing is lost and
     nothing is carried into the chat that opens. A chat the station no longer has takes its box with it. */
  function connect(next) {
    keep();
    view = next; shown = null;
    for (const kept of [boxes, lines]) for (const id of [...kept.keys()]) if (!chat(id)) kept.delete(id);
    view.set([]);
    Workstreams.watchUnsent(holds);
  }
  /* Does this chat hold anything of yours that has not gone: words, files, a message waiting its turn, a command the station is
     answering, words still being heard? Then it is not a blank one, and it stays with the agent it is with. */
  function holds(id) {
    const text = id === shown ? view.input.value : (boxes.get(id) || { text: '' }).text;
    return !!(text.trim() || (id === shown || boxes.has(id)) && files(id).length || view.waiting(id) || asked.includes(id)
      || take && take.id === id && Voice.isListening() || typeof VoiceLive !== 'undefined' && VoiceLive.isActive() && VoiceLive.boundSessionId() === id);
  }
  // -> call it once the station has answered
  function asking(id) { asked.push(id); return () => { asked.splice(asked.indexOf(id), 1); }; }
  function keep() {
    if (!view || !shown) return;
    for (const f of view.files()) if (!f.agent) f.agent = (chat(shown) || {}).agentId;   // one that came back from the queue
    boxes.set(shown, { text: spoken && view.input.value === spoken ? '' : view.input.value, files: view.files() });
  }
  function show(ws) {
    const id = (ws && ws.id) || null;
    if (!view || id === shown) return;
    keep();
    const b = id ? box(id) : { text: '', files: [] };
    shown = id;
    view.set(b.files); view.input.value = b.text; view.changed();
  }
  // words and files go into a chat's box, ahead of what is there (after it: what you said follows what you had typed)
  function put(id, text, more, after) {
    const join = was => (after ? [was, text] : [text, was]).filter(s => s && s.trim()).join('\n');
    if (id !== shown || !view) { const b = box(id); b.text = join(b.text); b.files = more.concat(b.files); return; }
    view.input.value = join(view.input.value); view.set(more.concat(view.files())); view.changed();
  }
  /* A message, answer or command that did not go is back in the box of the chat it was written in, with its files (the refs a
     message carries), ahead of what was typed there since. If you have opened another chat, a notice says so and opens it. */
  function back(id, text, refs) {
    const ws = chat(id);
    if (!ws) return;   // deleted meanwhile
    put(id, text, (refs || []).map(ref => ({ name: ref.name, kind: ref.kind, agent: ws.agentId, localUrl: null, status: 'ready', ref })));
    if (id !== shown) tell('Your message was not sent — it is back in the message box of “' + nameOf(ws) + '”.', id);
  }
  const nameOf = ws => (typeof App !== 'undefined' && App.sessionDisplayName && App.sessionDisplayName(ws)) || Workstreams.titleOf(ws);
  /* DICTATION. The words are worked out for a second or two after you stop talking: they go to the chat the mic was started in
     (listen -> its id). If it is on screen they are sent there; else they wait in its box, and a notice opens it. -> true when
     they were sent. */
  function listen() { return (take = home()); }
  function heard(id, text) {
    if (id === shown && view.say(text)) return true;
    const ws = chat(id);
    if (!ws) { tell('What you said was not sent: its chat was deleted.'); return false; }
    put(id, text, [], true);
    if (id !== shown) tell('What you said is in the message box of “' + nameOf(ws) + '”, not sent yet.', id);
    return false;
  }
  function hearing(text) { spoken = text; }
  // General is never made a group: a new one opens beside it, and the box goes along with the conversation
  function move(from, to) {
    keep();
    const b = box(from);
    boxes.delete(from);
    if (from === shown) { view.input.value = ''; view.set([]); view.changed(); }
    put(to, b.text, b.files);
  }
  // what was sent leaves its chat's box, on screen or not. Words typed and files added since stay.
  function sent(id, text, refs) {
    const left = files(id).filter(f => f.status === 'uploading' || (f.ref && !refs.includes(f.ref)));
    files(id).forEach(f => { if (!left.includes(f)) freePreview(f); });
    if (id !== shown) { const b = box(id); b.files = left; if (b.text.trim() === text) b.text = ''; return; }
    if (view.input.value.trim() === text) view.input.value = '';
    view.set(left); view.changed();
  }
  /* ↑ AND ↓ walk the messages sent in the chat on screen. Only an empty box starts, and only a line that is still exactly as it
     was sent is walked on from: words you typed or changed are never replaced. */
  function remember(text) {
    if (!text || !shown) return;
    if (!lines.has(shown)) lines.set(shown, { list: [], at: -1 });
    const s = lines.get(shown);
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
    boxes.delete(id); lines.delete(id);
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
    files(at.id).push(f);
    f.p = upload(file, at.agent).then(ref => {
      if (f.gone) return prune(ref, at.agent);   // taken out, or its chat deleted, while it uploaded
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

  return { connect, show, put, back, asking, listen, heard, hearing, move, sent, remember, recall, drop, home, attach, prune };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = Composer;
