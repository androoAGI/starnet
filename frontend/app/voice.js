/* STARNET — voice.js : two-way voice for the COMMS panel.

   INPUT  (click-to-talk): click the mic once to start recording and again to finish; the completed take feeds the text
          straight through Chat.send — identical to typing — so all of chat.js's
          busy / purpose / task-vs-talk logic is reused with zero duplication.
   OUTPUT (agent voice): when an agent speaks a conversational reply (the same moment
          it shows a speech bubble via World.say), it is spoken aloud using the agent's
          assigned built-in voice, or the existing station recipe when unassigned.
          Personality controls the words independently of the chosen voice.

   STT prefers the recorder → /api/stt (server Whisper) wherever the mic can be recorded — Chrome's
   browser-native SpeechRecognition is Google-served and CENSORS profanity to asterisks with no opt-out,
   so it is only the fallback (no MediaRecorder, `?stt=web`, or a sidecar with no STT credential).
   TTS is NEURAL-ONLY via the sidecar /api/tts. The client always asks the sidecar when the
   speaker is on — the sidecar owns the tier ladder (run-provider native voice → OpenRouter/
   Gemini/OpenAI → a free keyless neural floor) and decides what it can serve. There is NO
   robotic browser-speechSynthesis fallback: if every neural tier fails (total network loss),
   the chunk is simply SKIPPED (silence) and the honest degrade reason is pinned on the
   speaker-toggle tooltip. The reply text is always visible in COMMS — silence over cringe.

   Graceful degradation: no SpeechRecognition → the mic button hides; the speaker toggle needs
   only Audio + fetch (never speechSynthesis). A failed neural chunk plays nothing (the reply
   still shows as text + a room bubble); no permanent latch — the next reply re-probes. */
'use strict';

const Voice = (() => {
  const el = id => document.getElementById(id);
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition || null;
  // does this environment let us RECORD the mic (MediaRecorder → /api/stt)? This is the desktop path:
  // WebView2 ships getUserMedia/MediaRecorder but NOT SpeechRecognition, so browser-native STT is dead
  // there and voice mode was completely broken. `?stt=recorder` forces this path in a normal browser so
  // the desktop flow can be exercised without a Tauri build.
  const canRecordMic = !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && typeof MediaRecorder !== 'undefined');
  let forceRecorder = false, forceWebSpeech = false;
  try {
    forceRecorder = /(?:^|[?&])stt=recorder(?:&|$)/.test(location.search);
    forceWebSpeech = /(?:^|[?&])stt=web(?:&|$)/.test(location.search);
  } catch (_) {}
  const LS_SPEAK = 'starnet.voice.speak';
  const LS_CONVO = 'starnet.voice.convo';   // remembers the user WAS hands-free, so a refresh can offer one-tap resume
  const REARM_DELAY = 150;                 // ms after the agent stops talking before the mic re-opens (echo guard).
                                           // Neural <audio> stops synchronously on teardown, so a short guard is enough.
  const MAX_EMPTY = 3;                      // consecutive silent listens before the loop goes passive

  // Phosphor line-icons for the voice controls — single-color (currentColor) so they inherit the active
  // theme's phosphor tint + glow, matching the terminal UI instead of the off-brand OS color emoji.
  // Swapped by reflect*()/init below.
  const ICON = {
    mic: '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.4"><rect x="5.8" y="1.7" width="4.4" height="7.2" rx="2.2"/><path d="M3.7 7.5a4.3 4.3 0 0 0 8.6 0"/><path d="M8 11.8v2.4"/><path d="M5.4 14.2h5.2"/></svg>',
    spkOn: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.2 6.1h2.1L7.7 3.3v9.4L4.3 9.9H2.2z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="miter"/><g fill="none" stroke="currentColor" stroke-width="1.4"><path d="M10.3 6a3.2 3.2 0 0 1 0 4"/><path d="M12.4 4a6.2 6.2 0 0 1 0 8"/></g></svg>',
    spkOff: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2.2 6.1h2.1L7.7 3.3v9.4L4.3 9.9H2.2z" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="miter"/><g fill="none" stroke="currentColor" stroke-width="1.4"><path d="M10.6 6.4 13.4 9.2"/><path d="M13.4 6.4 10.6 9.2"/></g></svg>',
    modePtt: '<svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor"><path d="M2.2 3.2h11.6v7.2H7.4L4.6 12.9v-2.5H2.2z" stroke-width="1.4" stroke-linejoin="miter"/><g stroke-width="1.4"><path d="M5.5 5.9v1.8"/><path d="M8 5v3.6"/><path d="M10.5 5.9v1.8"/></g></svg>',
    modeLive: '<svg viewBox="0 0 16 16" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2.8 6.4v3.2"/><path d="M6.27 3.8v8.4"/><path d="M9.73 5.2v5.6"/><path d="M13.2 6.7v2.6"/></g></svg>'
  };

  // STT works if EITHER provider is usable: mic recording → /api/stt, or browser-native SpeechRecognition.
  // `?stt=recorder` forces the recorder; `?stt=web` forces browser-native SR (each hides the mic if its
  // forced provider is unusable, so the forced path is what actually gets exercised).
  const canListen = () => forceRecorder ? canRecordMic : (forceWebSpeech ? !!SR : (canRecordMic || !!SR));
  // can we produce the agent's (neural) voice at all? Neural playback needs only an <audio> element and
  // fetch — NOT speechSynthesis. The sidecar owns the tier ladder incl. a free keyless floor, so any
  // browser that can play audio can speak. (Used to gate the speaker toggle's visibility.)
  const canSpeak = () => (typeof Audio !== 'undefined') && (typeof fetch !== 'undefined');

  // ---- prefs --------------------------------------------------------------
  // do agents speak their replies aloud? (the Commander's saved choice). DEFAULT OFF — and keep it off: when the speaker is
  // on, chat.js routes even a real TASK to the one-on-one 'talk' stance (the agent faces you and answers on
  // the spot) INSTEAD of walking to its workstation. Defaulting this ON silently suppressed the signature
  // desk trip for every task on an untouched agent ("gave it a task, it just stood there"). Voice is opt-in;
  // a user who turns it on (or opens a hands-free session, which borrows it: setSpeaker) gets the spoken one-on-one.
  const speaker = VoiceState.speaker({ key: LS_SPEAK, storage: () => localStorage });
  let convoMode = false;     // hands-free loop — a per-session mode (each game starts in push-to-talk)
  function loadPref(k, dflt) { try { const v = localStorage.getItem(k); return v == null ? dflt : v === '1'; } catch (_) { return dflt; } }
  function savePref(k, on) { try { localStorage.setItem(k, on ? '1' : '0'); } catch (_) {} }

  // ---- UI handles (wired in init) -----------------------------------------
  let micBtn = null, toggleBtn = null, modeBtn = null, inputEl = null, statusEl = null;
  let dictShown = '';   // DRAFT PROTECTION: exactly what dictation last wrote into the composer — the only text a listen is ever allowed to overwrite or clear
  let dictHome = null;  // the chat this take was started in (composer.js): its words show, and go, only there. null: a Live call, which keeps its own chat
  const dictHere = () => !dictHome || Composer.home().id === dictHome.id;
  let entered = null;   // ENTER ON WORDS STILL BEING HEARD (finishTake): { words, as they were shown; go(words); timer } until the whole of them is in
  let spent = false;    // …and from that Enter on, this take writes nothing more in the box and sends nothing of its own
  const HEARD_MS = 30000;   // how long an entered message waits for its last words before it goes with the ones that were shown
  let activeVoiceId = 'agent';      // identity used to pick the current agent's voice
  let activePersonaId = (typeof Personas !== 'undefined' && Personas.DEFAULT_ID) || 'professional';   // drives the in-character task acknowledgments (overwritten from the live agent in Voice.init)
  let listening = false, speaking = false, savedStatus = '';
  let coordinator = null;           // OAuth/local live surface hooks; null preserves the classic voice path
  // hands-free loop bookkeeping
  let rearmTimer = null;            // pending mic re-open
  let emptyStreak = 0;              // silent listens in a row (→ go passive instead of looping forever)
  let micErrStreak = 0;             // hard recognizer errors in a row (→ pause the Live mic and say why)
  let takeErr = false;              // did the current take end in a hard error? (a clean take resets the streak)
  const MAX_MIC_ERRORS = 3;
  // Plain words for recognizer failure codes — the raw ids ('stt-failed', 'network', 'native-unavailable')
  // reached the COMMS status line and the Commander had nothing to act on.
  function micErrorText(code) {
    const c = String(code || '');
    if (c === 'native-unavailable') return 'Windows dictation isn’t responding';
    if (c === 'network') return 'the speech service can’t be reached';
    if (c === 'audio-capture') return 'no microphone was found';
    if (c === 'stt-failed') return 'transcription failed';
    if (c === 'start-failed') return 'the microphone couldn’t start';
    if (c === 'unsupported') return 'speech input isn’t available here';
    return 'speech input failed';
  }
  let sentThisListen = false;       // did the just-finished listen actually send a message?
  let discarding = false;           // teardown in progress → drop any buffered transcript (don't send)
  let resumePending = false;        // a refresh dropped hands-free → the mode button pulses to invite one-tap resume

  // a single status seam: prefer Chat.status (it owns #chat-status), fall back to the DOM node.
  function setStatus(s) {
    if (typeof Chat !== 'undefined' && Chat.status) Chat.status(s);
    else if (statusEl) statusEl.textContent = s;
  }
  function currentStatusText() { return statusEl ? statusEl.textContent : ''; }
  function coordinatorEvent(name, payload) {
    try { if (coordinator && typeof coordinator[name] === 'function') coordinator[name](payload); } catch (_) {}
  }
  /* A DIAGNOSTIC status must outlive the same-tick restore. The recorder's finish() writes the /api/stt
     degrade reason and then calls cb.onEnd() -> endListening() inside the SAME synchronous .then body, and
     Chat.status is a plain `textContent =` with no queue, so the browser only ever painted the LAST write:
     the reason had a zero-frame lifetime and the only surviving trace was a console.warn nobody has open.
     Park it here instead — endListening's restore and the hands-free give-up line both prefer it, and it is
     cleared as soon as it has been honored or a listen actually produces a transcript. */
  let pendingDiag = '';
  function setDiagStatus(msg) { pendingDiag = String(msg == null ? '' : msg); setStatus(pendingDiag); }
  function takeDiag() { const d = pendingDiag; pendingDiag = ''; return d; }

  /* ======================================================================
     OUTPUT — the agent's voice (TTS)
     ====================================================================== */

  function onSpeakStart() {
    // ECHO GUARD for Live dictation: the mic re-opens while the run thinks (so the Commander can steer), but
    // dictation engines cannot tell the agent's voice from the Commander's — a take still open when audio
    // starts would send the agent's own sentence back as the next message. Discard it; the reply's end re-arms.
    if (coordinator && convoMode && listening) { discardDictation(); listening = false; setMicState(false); try { sttProvider.abort(); } catch (_) {} }
    speaking = true; setSpeaking(true); duckSfx(true); coordinatorEvent('onState', 'speaking'); startOutputMeter();
  }
  function onSpeakEnd() {
    // Meter teardown is deliberately unconditional. A failed media element can fire after another
    // path already cleared `speaking`; leaving the rAF alive in that race would pin the live panel
    // to the agent side forever.
    stopOutputMeter();
    outAnalyser = null;
    if (!speaking) return;
    speaking = false;
    setSpeaking(false);
    coordinatorEvent('onState', busyNow() ? 'thinking' : 'ready');
  }

  /* ---- THE AGENT'S SIDE OF THE METER ------------------------------------------------------------
     A phone call shows you both voices: your own level, and the other party's in its own colour. The
     agent's half is read off `outAnalyser` — a tap on whichever chain (transmission / machine shell)
     the CURRENT playback is routed through, i.e. the exact signal leaving for the speakers.
     It is NOT a timer and NOT an envelope guessed from the text: when playback is dry (WebAudio routing
     failed) there is no tap, so this reports 0 and the agent's half of the meter stays flat rather than
     inventing motion the speakers aren't making. Only runs while a live panel is attached. */
  let outAnalyser = null, outRaf = 0, outBuf = null;
  function outputLevelTick() {
    outRaf = 0;
    if (!speaking || !coordinator) return;
    let rms = 0;
    const an = outAnalyser;
    if (an) {
      try {
        if (!outBuf || outBuf.length !== an.fftSize) outBuf = new Float32Array(an.fftSize);
        an.getFloatTimeDomainData(outBuf);
        let e = 0;
        for (let i = 0; i < outBuf.length; i++) e += outBuf[i] * outBuf[i];
        rms = Math.sqrt(e / outBuf.length);
      } catch (_) { rms = 0; }
    }
    coordinatorEvent('onOutputLevel', rms);
    if (typeof requestAnimationFrame === 'function') outRaf = requestAnimationFrame(outputLevelTick);
  }
  function startOutputMeter() {
    if (!coordinator || outRaf || typeof requestAnimationFrame !== 'function') return;
    outRaf = requestAnimationFrame(outputLevelTick);
  }
  function stopOutputMeter() {
    if (outRaf && typeof cancelAnimationFrame === 'function') { try { cancelAnimationFrame(outRaf); } catch (_) {} }
    outRaf = 0;
    coordinatorEvent('onOutputLevel', 0);   // the agent stopped talking: say so, don't leave the last frame lit
  }

  /* ---- neural TTS — the agent's ONLY voice -----------------------------------------------------
     Hits the sidecar /api/tts and plays the returned audio. The sidecar owns the whole tier ladder
     (run-provider native voice → OpenRouter/Gemini/OpenAI → a free keyless neural floor), so the client
     always asks whenever the speaker is on and the sidecar decides what it can serve. There is NO robotic
     speechSynthesis fallback: any failure just SKIPS that chunk (silence) and pins the honest reason on the
     speaker-toggle tooltip. No permanent latch — a 'no key'/error only cools the neural path off briefly. */
  const TTS_MODEL = 'google/gemini-3.1-flash-tts-preview';
  let neuralColdUntil = 0;        // after a neural error, skip the round-trip (stay silent) until this time (ms)
  let neuralColdTerminal = false; // true while the cold-off is the long no-key/billing one (a new reply honors only that)
  // The clock every cold-off and sentence deadline reads. Voice.init({ now }) injects one (tests drive the cold-offs
  // deterministically instead of sleeping past them — gh#38); the page leaves it at Date.now.
  let clock = null;
  const clockNow = () => (clock ? Number(clock()) : Date.now());
  // how long to cool off after a TRANSIENT neural error. Keep this SHORT: one blip shouldn't rob several
  // replies of the real voice — we retry neural on essentially the next reply.
  const NEURAL_COLD_MS = 4000;
  // 'no key' and billing failures (402 / "insufficient credits") are NOT transient — retrying on every reply
  // just burns a round-trip per sentence. Back off much longer, and above all TELL the user (2026-07-07
  // escape: OpenRouter credits ran dry and the whole station went silent with zero explanation — the degrade
  // itself was fine, the silence ABOUT it wasn't). NB: NO permanent latch — this is a 60s cold-off that ANY
  // speaker-toggle clears, so a spurious startup 'no key' never disables voice for the whole session.
  const BILLING_COLD_MS = 60000;
  // A cold-off may never guillotine a reply already in flight (see startSynth). Each reply counts its OWN consecutive
  // neural failures (reply.fails, on its record) and whether it has attempted a synth at all (reply.tried: only then may
  // it outrank the cold-off — a brand-new reply still honors it in full). MID_REPLY_GIVEUP failures in a row let the
  // cold-off silence the rest of that reply, so a dead provider costs a couple of round-trips per reply, not per sentence.
  const MID_REPLY_GIVEUP = 2;
  const RETRY_GAP_MS = [400, 1200];   // wait before retry 1 / retry 2: a blip must outlive ~1.6 s to cost a sentence
  let fbStreak = 0;        // consecutive neural failures (reset by the next neural success)
  let fbNotified = '';     // reason class already surfaced this outage — notify once, not once per sentence
  /* A reason is a semicolon-joined LADDER of everything the sidecar tried, not one verdict:
       'no key; edge: edge timeout'                              (keyless station, the free floor blipped)
       'openrouter 402 — insufficient credits; edge: empty audio' (wallet empty AND the floor blipped)
     Two different questions get asked of it, and answering both with one terminal-class-first substring
     test was the bug: on a keyless station 'no key' is a STRUCTURAL constant the sidecar always prefixes,
     so the transient half was invisible — the one-shot retry never fired, the 60s billing cold-off armed
     instead of the 4s one, and the tooltip demanded a credential for a network hiccup on a voice path that
     is keyless by design. Split the two questions:
       classifyFallback  -> WHAT TO SAY   (the worst thing that is actually actionable)
       retryableFallback -> HOW LONG TO BACK OFF (is any leg worth trying again in seconds?) */
  // An empty wallet will not fix itself. NB 'insufficient_quota' is OpenAI's TERMINAL billing error and
  // must stay here, while Gemini answers a PER-MINUTE 429 with "Quota exceeded for quota metric" — a bare
  // /quota/ test conflated the two and bought 60s of silence for something that clears in seconds.
  const TERMINAL_BILLING = /\b402\b|insufficient[ _-]?credit|insufficient[ _-]?quota|payment required|billing|out of credit/i;
  const TRANSIENT_LEG = /\b429\b|\b5\d\d\b|rate[ _-]?limit|quota exceeded|too many requests|timeout|timed out|temporarily|unavailable|unreachable|network|socket|ECONN|ETIMEDOUT|EAI_AGAIN|empty audio|aborted/i;
  // Judge each ';'-joined LEG on its own (sweep 2026-10-20). Whole-string tests let OpenAI's insufficient_quota —
  // sent as HTTP 429 — buy two retries and the 4s cold-off, and let the bare word 'billing' in Gemini's standard
  // per-minute 429 text ("check your plan and billing details … retry in 23s") pin "out of credits" on a rate limit.
  // A named empty wallet wins over its leg's status code; a rate-limited leg that merely mentions billing is a rate limit.
  const legsOf = reason => String(reason == null ? '' : reason).split(/;\s+/);
  const billingLeg = l => /\b402\b|insufficient[ _-]?(?:credit|quota|funds)|payment required|out of credit/i.test(l) || (TERMINAL_BILLING.test(l) && !TRANSIENT_LEG.test(l));
  const transientLeg = l => TRANSIENT_LEG.test(l) && !billingLeg(l);
  // LEGACY READING (an older sidecar that sends only `reason`, kept for one release): see legacyVerdict below.
  function classifyFallback(reason) {
    const r = String(reason == null ? '' : reason);
    if (legsOf(r).some(billingLeg)) return 'credits';
    // 'no key' is structural. With a transient leg in the ladder the station does NOT need a credential —
    // the free floor does have voice and simply blipped, so sending the user to buy a key would be a lie.
    if (/no key/i.test(r)) return legsOf(r).some(transientLeg) ? 'error' : 'nokey';
    if (legsOf(r).some(transientLeg)) return 'error';
    // Nothing in the ladder is a failure we know (2026-10-26: Microsoft started refusing the Edge token with HTTP 403,
    // which matched no class, so every keyless station retried a permanent refusal as a blip and said only
    // "unreachable"). An unknown failure is TERMINAL and NAMED: the tooltip quotes it.
    return 'unknown';
  }
  function retryableFallback(reason) {
    const r = String(reason == null ? '' : reason);
    // something in the ladder may well work now. Anything else — billing, no key, or a failure we cannot classify —
    // will not fix itself in seconds, so it is NOT retried as a blip (an unclassified error used to be).
    return legsOf(r).some(transientLeg);
  }
  // A refused reply with no JSON body (rejectBadApiToken's 403 'forbidden token', an HTML 5xx) read through the ONE
  // shared classifier: a 403 is a restart only when the page's stale-token recovery proved it (Harness.sessionStale).
  function apiFailureOf(r) {
    try {
      if (typeof Harness !== 'undefined' && Harness && typeof Harness.classifyApiFailure === 'function') return Harness.classifyApiFailure(r);
    } catch (_) { /* fall through to the bare status */ }
    return null;
  }

  /* ---- SpeechOutcome on the desk ---------------------------------------------------------------------------------
     The sidecar answers every failed sentence with a TYPED outcome (sidecar/speech-outcome.js):
       { ok:false, terminal, retryAfterMs, code, engine, legs:[{ engine, code, http, detail }] }
     and the desk decides retries, the cold-off, the tooltip and the note from `terminal` and `code` ONLY — it no longer
     re-reads free text with regexes (a reason no regex knew, Edge's HTTP 403 on 10-26, was retried as a blip on every
     sentence). Every failure becomes one verdict:
       typed     the sidecar's outcome. A code this desk does not know is TERMINAL and NAMED, whatever it claims.
       client    a failure the desk saw itself: its own timeout, no connection, or a refused reply with no envelope
                 (read through Harness.classifyApiFailure: a stale-token 403 consults Harness.sessionStale).
       legacy    an older sidecar sent only `reason` (kept for one release): classifyFallback / retryableFallback. */
  const SPEECH_CODES = {   // code -> terminal? (the sidecar's vocabulary, plus the desk's own client codes)
    timeout: false, network: false, cut_stream: false, empty_audio: false, rate_limited: false, upstream_unavailable: false,
    local_failed: false, station_unavailable: false,
    no_key: true, disabled: true, refused: true, auth: true, billing: true, bad_request: true, bad_response: true,
    text_too_long: true, no_text: true, bad_input: true, local_unavailable: true, internal_error: true, cancelled: true,
    unknown: true, stale_session: true, token_withheld: true, forbidden: true, http_error: true
  };
  const knownSpeechCode = c => Object.prototype.hasOwnProperty.call(SPEECH_CODES, c);
  // the words a leg's engine is called by, in the tooltip and the note
  const ENGINE_NAMES = { edge: 'the free Edge voice', openrouter: 'OpenRouter', gemini: 'Gemini', openai: 'OpenAI', elevenlabs: 'ElevenLabs',
    'local-kokoro': 'the built-in voice', keyed: 'the keyed voice', station: 'the station', request: 'the request' };
  const engineName = e => ENGINE_NAMES[e] || (e ? String(e) : 'the voice');
  const clipText = (s, n) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n || 120);
  function typedVerdict(outcome, reason) {
    const code = String(outcome.code);
    const known = knownSpeechCode(code);
    const legs = Array.isArray(outcome.legs) ? outcome.legs.filter(l => l && typeof l === 'object') : [];
    const lead = legs.find(l => l.code === code && (!outcome.engine || l.engine === outcome.engine)) || legs.find(l => l.code === code) || {};
    return { source: 'typed', code, known, terminal: !known || outcome.terminal !== false,
      retryAfterMs: Math.max(0, Number(outcome.retryAfterMs) || 0), engine: String(outcome.engine || lead.engine || ''),
      http: Number(lead.http) || 0, detail: String(lead.detail || ''), legs, reason: String(reason || '') };
  }
  function clientVerdict(code, terminal, detail, http) {
    return { source: 'client', code, known: true, terminal: !!terminal, retryAfterMs: 0, engine: 'station', http: Number(http) || 0, detail: String(detail || ''), legs: [], reason: String(detail || code) };
  }
  function legacyVerdict(reason) {
    const r = String(reason == null ? '' : reason);
    const code = { credits: 'billing', nokey: 'no_key', error: 'legacy_transient', unknown: 'legacy_unknown' }[classifyFallback(r)];
    return { source: 'legacy', code, known: true, terminal: !retryableFallback(r), retryAfterMs: 0, engine: '', http: 0, detail: r, legs: [], reason: r };
  }
  // the envelope /api/tts answered (or none), read ONCE into a verdict
  function verdictOf(j, r) {
    if (j && j.outcome && typeof j.outcome === 'object' && j.outcome.code) return Object.assign(typedVerdict(j.outcome, j.reason || j.error), { retried: j.retried === true });
    if (j && (j.reason || j.error)) return legacyVerdict(j.reason || j.error);
    if (r && r.ok === false) {
      const f = apiFailureOf(r);
      if (f) return clientVerdict(f.code, f.terminal, f.message, f.status);
      const s = Number(r.status) || 0;
      return clientVerdict(s >= 500 || s === 429 || s === 408 ? 'station_unavailable' : 'http_error', !(s >= 500 || s === 429 || s === 408), 'HTTP ' + s, s);
    }
    return clientVerdict('bad_response', true, 'the station answered HTTP ' + (r && r.status) + ' with no audio and no reason', r && r.status);
  }
  const RETRY_WAIT_MAX_MS = 3000;   // a provider that asks for a longer wait is not retried inside the sentence
  // retried: the sidecar's ladder already spent the one retry rule on this sentence (sidecar/speech-ladder.js); asking
  // again would multiply it, so only a failure the ladder never saw (no answer, an older sidecar) is retried here
  const retryableVerdict = v => !!v && !v.terminal && !v.retried && !(v.retryAfterMs > RETRY_WAIT_MAX_MS);
  // Failures the user can act on are named at once; a blip only once it proves persistent (three in a row).
  const NAMED_AT_ONCE = { billing: 1, auth: 1, no_key: 1, stale_session: 1, token_withheld: 1 };
  // What happened, in a few words: the note under the speaker and the tooltip both say it. The bare code is for a report:
  // only the tooltip (`detail`) carries it.
  function speechSays(v, detail) {
    const who = engineName(v.engine);
    const http = detail && v.http ? ' (HTTP ' + v.http + ')' : '';
    switch (v.code) {
      case 'billing': return v.engine ? who + ' is out of credits' : 'voice provider out of credits';
      case 'auth': return who + ' rejected the key' + http;
      case 'no_key': return 'no OpenRouter, Gemini, or OpenAI credential';
      case 'disabled': return who + ' is switched off';
      case 'refused': return who + ' refused the request' + http;
      case 'timeout': return who + ' timed out';
      case 'network': return who + ' could not be reached';
      case 'cut_stream': return who + ' cut the audio short';
      case 'empty_audio': return who + ' returned no audio';
      case 'rate_limited': return who + ' is rate-limited' + (v.retryAfterMs ? ' (retry in ' + Math.ceil(v.retryAfterMs / 1000) + 's)' : '');
      case 'upstream_unavailable': return who + ' is temporarily unavailable' + http;
      case 'local_failed': return 'the built-in voice failed this sentence';
      case 'local_unavailable': return 'the built-in voice is not available';
      case 'stale_session': return 'the station restarted; reload this page to reconnect';
      case 'token_withheld': return 'this browser was not verified as your own account (see the station notice)';
      case 'station_unavailable': return 'the station did not answer' + http;
      case 'internal_error': return 'the station’s voice handler failed' + (v.detail ? ': ' + clipText(v.detail) : '');
      case 'legacy_transient': return 'voice synthesis failed';
      case 'legacy_unknown': return clipText(v.reason || 'voice synthesis failed', 140);
      case 'http_error': return 'the station could not do it' + http;
      case 'bad_response': return who + ' answered without audio' + http;
      default: return (v.known ? who + ': ' : '') + String(v.code).replace(/_/g, ' ') + http + (v.detail ? ' — ' + clipText(v.detail) : '');
    }
  }
  const edgeSwitchedOff = v => (v.legs || []).some(l => l.engine === 'edge' && l.code === 'disabled');
  function speechTooltip(v) {
    if (v.code === 'no_key') return 'real voice needs an OpenRouter, Gemini, or OpenAI credential' + (edgeSwitchedOff(v) ? ' — the free Edge voice is switched off' : '') + ' · reply shown as text';
    if (v.code === 'billing') return 'real voice offline — ' + speechSays(v, true) + ' · reply shown as text';
    if (v.code === 'stale_session' || v.code === 'token_withheld') return 'voice offline — ' + speechSays(v, true) + ' · reply shown as text';
    if (v.code === 'legacy_transient') return 'real voice unreachable · reply shown as text';
    if (!v.terminal) return 'real voice unreachable — ' + speechSays(v, true) + ' · reply shown as text';
    return 'real voice failed — ' + speechSays(v, true) + ' · reply shown as text';
  }
  // TRUTHFUL TELEMETRY, off the header. The voice swap must never be silent, but the COMMS status bar
  // (#chat-status) is for RUN-STATE only — never voice-outage banners (Andrew 2026-07-13: "there should
  // never be text on the comms panel on that bar"). So pin the honest reason on the speaker toggle's
  // TOOLTIP once per outage (transient blips only after they prove persistent, so a one-off hiccup doesn't
  // nag); it stays inspectable on hover and the recovery path (noteNeuralOk→reflectToggle) clears it once
  // the neural voice is back. We never call setStatus() with it.
  let fbMsg = '';          // the honest degrade reason — shown ONLY on the toggle tooltip, cleared on neural recovery
  let neuralColdStale = false;   // the terminal cold-off was bought by a stale session: it lifts once the page reconnects
  function noteFallback(v) {
    fbStreak++;
    // The long cold-off is bought by IRRECOVERABILITY (the verdict's `terminal`), not by the message: a ladder whose
    // floor timed out is worth asking again in seconds even when an earlier leg said 402. A provider that named its
    // wait (Retry-After) is not asked again before it, though the next reply still gets its one opening request.
    if (v.terminal) { neuralColdUntil = clockNow() + BILLING_COLD_MS; neuralColdTerminal = true; neuralColdStale = v.code === 'stale_session'; }
    else if (v.retryAfterMs > 0) neuralColdUntil = Math.max(neuralColdUntil, clockNow() + Math.min(BILLING_COLD_MS, v.retryAfterMs));
    if (!v.terminal && !NAMED_AT_ONCE[v.code] && fbStreak < 3) return;
    // Truthful: there is no "backup voice" anymore — a failed chunk plays nothing and the reply stays
    // visible as text in COMMS. Say exactly that, naming the leg that failed. Pinned on the toggle tooltip only.
    const msg = speechTooltip(v);
    if (fbNotified === msg) return;   // once per distinct reason, not once per sentence
    fbNotified = msg;
    fbMsg = msg;
    if (toggleBtn) toggleBtn.title = fbMsg;
  }
  // The terminal cold-off holds until its clock runs out — except a stale session's, which ends the moment the page
  // has reconnected (the recovery adopts the new key on any refused call; voice must not stay mute for the rest of it).
  function terminalColdHolds() {
    if (!neuralColdTerminal || clockNow() >= neuralColdUntil) return false;
    if (neuralColdStale && typeof Harness !== 'undefined' && Harness && typeof Harness.sessionStale === 'function' && !Harness.sessionStale()) return false;
    return true;
  }

  // a chunk actually spoke → the neural path is PROVEN alive, so LIFT the cold-off too. Without this, a
  // single blip's 4s cold-off kept suppressing the rest of the reply (and the next reply's opening words)
  // even though the very next call would have succeeded.
  function noteNeuralOk() { fbStreak = 0; neuralColdUntil = 0; neuralColdTerminal = false; neuralColdStale = false; if (fbNotified) { fbNotified = ''; fbMsg = ''; reflectToggle(); } }
  // ANY toggle of the speaker button clears all cold-offs and re-probes the neural path fresh (no latch).
  function clearNeuralCold() { neuralColdUntil = 0; neuralColdTerminal = false; neuralColdStale = false; fbStreak = 0; if (fbNotified) { fbNotified = ''; fbMsg = ''; } }
  // The ONE page credential /api/stt may use: the page's OpenRouter key, as an explicit {provider, key} pair (the
  // sidecar's only page-key STT leg is OpenRouter's audio-in chat model). Never the run provider's key.
  function sttCred() {
    const key = (typeof Harness !== 'undefined' && Harness.getKey) ? String(Harness.getKey('openrouter') || '') : '';
    return key ? { key, provider: 'openrouter' } : { key: '', provider: '' };
  }
  // Providers whose credential can synthesize the neural voice, in default preference order. The sidecar
  // mirrors this list — Codex (ChatGPT OAuth) is NOT on it because that token has no audio endpoint to call.
  const TTS_PROVIDERS = ['openrouter', 'gemini', 'openai'];
  // the provider the user actually RUNS agents on (the connect-screen choice). Its NATIVE voice API is
  // preferred, so the station speaks from the same account it thinks with — an OpenAI station speaks via
  // OpenAI, a Gemini station via Gemini. A run provider with no voice API (codex/anthropic/…) simply isn't
  // in TTS_PROVIDERS and the default order stands.
  function runProvider() {
    try { return (typeof Harness !== 'undefined' && Harness.getProv) ? String(Harness.getProv() || '') : ''; } catch (_) { return ''; }
  }
  function ttsProviderOrder() {
    const p = runProvider();
    return TTS_PROVIDERS.indexOf(p) >= 0 ? [p].concat(TTS_PROVIDERS.filter(x => x !== p)) : TTS_PROVIDERS;
  }
  // the best TTS-capable credential the PAGE holds → {key, provider}. Empty key is fine (desktop / dev:
  // the sidecar resolves its own keychain/env credential); provider then rides along as '' too.
  function ttsCred() {
    if (typeof Harness !== 'undefined' && Harness.getKey) {
      for (const p of ttsProviderOrder()) { const k = Harness.getKey(p) || ''; if (k) return { key: k, provider: p }; }
    }
    return { key: '', provider: '' };
  }
  function ttsConfig() {
    // ONE LOCKED VOICE (Andrew, 2026-07-12): every agent, every persona, speaks as ULTRON —
    // Personas.STATION_VOICE (Algenib + machine shell). Personality changes the WORDS only; the
    // literal fallback below keeps the same identity if personas.js isn't loaded (tests, tools).
    // ttsStyle is the natural-language delivery instruction the sidecar folds into the input (and the
    // cache key). ttsShell is the "machine shell" FX chain ({metal,digitize,reverb} in 0..1) applied on
    // playback — Ultron's cold-metal body; a shell bypasses the transmission color (below).
    const v = (typeof Personas !== 'undefined' && Personas.STATION_VOICE) || null;
    return {
      model: TTS_MODEL,
      voice: (v && v.ttsVoice) || 'Algenib',
      speed: (v && v.ttsSpeed) || 1.0,
      style: (v && v.ttsStyle) || '',
      deep: !!(v && v.ttsDeep),
      shell: (v && v.ttsShell) || { metal: 1.0, digitize: 0.4, reverb: 0.6 }
    };
  }
  /* PRE-WARM the voice cache: when the speaker turns on, quietly synthesize the active persona's stock lines
     (ambient mutters + the sample reply) so those exact lines later play INSTANTLY from the sidecar's disk
     cache instead of paying a synth round-trip mid-conversation. Sequential + fire-and-forget + low urgency:
     never blocks the UI, never fights a live reply for bandwidth. Always asks the sidecar (it owns the tier
     ladder incl. a free keyless floor); skips only while the neural path is cooling off after a failure.
     Idempotent per persona so toggling doesn't re-warm needlessly. */
  let prewarmedFor = null;
  async function prewarmVoice() {
    if (!speaker.isOn()) return;
    if (clockNow() < neuralColdUntil) return;        // neural path cooling off after a failure → don't hammer
    if (draining()) return;                          // a LIVE reply owns the voice path — never warm in front of it
    if (prewarmedFor === activePersonaId) return;   // already warmed this persona's shelf
    prewarmedFor = activePersonaId;
    const p = (typeof Personas !== 'undefined' && Personas.get) ? Personas.get(activePersonaId) : null;
    if (!p) return;
    const cfg = ttsConfig(), cred = ttsCred();
    const lines = [];
    if (Array.isArray(p.ambientLines) && p.ambientLines.length) {
      for (const l of p.ambientLines) lines.push(l);
      const ack = toolAckLine('', activePersonaId);
      if (ack) lines.push(ack);
    }
    if (p.sampleVoiceReply) lines.push(p.sampleVoiceReply);
    for (const raw of lines) {
      const text = speakable(raw);
      if (!text) continue;
      // a reply started mid-warm → YIELD the provider to it at once. Background warm calls racing the live
      // reply's chunks is exactly how a rate-limited provider 429s the reply's second sentence — and a single
      // failed chunk is what used to take the whole rest of the reply down with it. Re-armed for a later warm.
      if (draining()) { prewarmedFor = null; break; }
      try {
        // warm the SAME cache key the live path will request (model|voice|style|text) — we only need the
        // sidecar to synthesize + cache it; we discard the audio. A failure is silent (best-effort).
        const r = await fetch('/api/tts', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ key: cred.key, keyProvider: cred.provider, preferProvider: runProvider(), text, model: cfg.model, voice: cfg.voice, style: cfg.style })
        });
        try { await r.arrayBuffer(); } catch (_) {}
      } catch (_) { break; }   // network gone → stop warming, don't hammer
      if (!speaker.isOn()) break;   // user muted mid-warm → abandon
    }
  }

  /* Convert a file path into a short spoken basename ("voice live dot js") instead of collapsing
     every path in a coding reply to "that file". Opaque/hash/folder-only paths still read as "that file". */
  function speakPath(_m, lead, rawPath) {
    const tail = (rawPath.match(/[.]+$/) || [''])[0];
    const clean = rawPath.slice(0, rawPath.length - tail.length).replace(/[\/\\]+$/, '');
    // Relative paths need file evidence. A slash alone also occurs in dates, counts and choices.
    if (!/^(?:[A-Za-z]:|[~.]?[\/\\]|\.\.[\/\\])/.test(clean) && !/\.[A-Za-z0-9]{1,8}$/.test(clean)) return _m;
    const base = clean.split(/[\/\\]/).pop() || '';
    const m = /^([A-Za-z][A-Za-z0-9_.-]{0,24})\.([A-Za-z0-9]{1,6})$/.exec(base);
    if (!m || /[a-f0-9]{12,}/i.test(m[1])) return lead + 'that file' + tail;
    const stem = m[1].replace(/[-_]+/g, ' ').replace(/\./g, ' dot ').replace(/\s+/g, ' ').trim();
    return lead + stem + ' dot ' + m[2].toLowerCase() + tail;
  }

  /* text → speakable: strip what TTS would otherwise read LITERALLY (markdown, emoji, URLs/paths, and
     ALL-CAPS names it'd spell out letter-by-letter). VOICE_MODE_RULES only ASKS the model to avoid these;
     this is the enforcement the prompt can't guarantee. Pure + cheap; runs on every spoken line. */
  function speakable(s) {
    s = String(s || '');
    s = s.replace(/<think>[\s\S]*?<\/think>/gi, ' ');               // leaked reasoning blocks
    s = s.replace(/\b(?:FORK|TASK_QUESTION)\s*:[^\n]*/gi, ' ');     // choice markers (chips carry them; spoken they're "pipe pipe" + every option) — chat.js suppresses these upstream, this is the last line of defense
    s = s.replace(/```[\s\S]*?```/g, ' ');                          // code fences
    s = s.replace(/`([^`]+)`/g, '$1');                              // inline code
    s = s.replace(/!?\[([^\]]*)\]\(([^)]+)\)/g, '$1');              // [label](url) / ![alt](url) → label
    s = s.replace(/https?:\/\/\S+/g, 'a link');                     // bare URLs
    s = s.replace(/(^|\s)([A-Za-z]:[\/\\][\w./\\-]+)/g, speakPath); // Windows drive paths (C:\…) → short basename or "that file"
    s = s.replace(/(^|\s)((?:[~.]?[\/\\]|[A-Za-z0-9_.-]+[\/\\])[\w./\\-]+)/g, speakPath); // POSIX/relative paths → short basename or "that file"
    s = s.replace(/^#{1,6}\s*/gm, '');                              // headers
    s = s.replace(/^\s*[-*+]\s+/gm, '');                            // bullet markers
    s = s.replace(/^\s*\d+\.\s+/gm, '');                            // numbered-list markers
    s = s.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*]+)\*/g, '$1').replace(/_([^_]+)_/g, '$1'); // emphasis
    s = s.replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2190}-\u{21FF}\u{2B00}-\u{2BFF}️]/gu, ' '); // emoji/arrows
    s = s.replace(/\b([A-Z]{4,})\b/g, m => m[0] + m.slice(1).toLowerCase()); // ULTRON → Ultron (keep AI/OK/API)
    // a line that ends with no punctuation (a bullet, a heading) ENDS a sentence when read aloud — collapsed
    // into one line it became a breathless run-on ("fixed the voice added tests updated the docs").
    s = s.replace(/([^\s.!?…:;,])[ \t]*\n+(?=\s*\S)/g, '$1. ');
    return s.replace(/\s+/g, ' ').trim();
  }

  /* duck the game SFX while the agent talks so its voice isn't fought by station blips. SFX.vol is a
     plain master multiplier; save it once on the first chunk and restore when the WHOLE reply ends
     (not per-chunk, so the bed doesn't pump between sentences). Idempotent + try/guarded. */
  let _duckSaved = null;
  function duckSfx(on) {
    try {
      if (typeof SFX === 'undefined') return;
      if (on) { if (_duckSaved == null) { _duckSaved = SFX.vol; SFX.vol = SFX.vol * 0.28; } }
      else if (_duckSaved != null) { SFX.vol = _duckSaved; _duckSaved = null; }
    } catch (_) {}
  }

  /* split one utterance that's too long for a single synth call, keeping each piece under the sidecar's
     1200-char cap — so a long reply is spoken IN FULL instead of guillotined mid-word. THE shared splitter
     (speech-split.js, the sidecar's rule mirrored here): "v0.13.2", "$4.99" and "Dr. Smith" are never cut at a dot. */
  const Split = (typeof SpeechSplit !== 'undefined' && SpeechSplit) || (typeof require === 'function' ? (() => { try { return require('./speech-split.js'); } catch (_) { return null; } })() : null);
  function splitForTts(t, max) {
    if (t.length <= max) return [t];
    if (Split) return Split.pack(t, max);
    const out = [];   // the splitter is missing (a stripped page or harness): never lose words, cut at the last space
    let s = t;
    while (s.length > max) { const sp = s.lastIndexOf(' ', max); const cut = sp > max * 0.4 ? sp : max; out.push(s.slice(0, cut).trim()); s = s.slice(cut).trim(); }
    if (s) out.push(s);
    return out;
  }

  let currentAudio = null, currentAudioCleanup = null;
  function stopAudio() {
    if (currentAudio) { try { currentAudio.pause(); } catch (_) {} currentAudio = null; }
    // pause() does not fire `ended`, so revoke the blob URL here as well as on a natural finish.
    // This path is used by barge-in and replacement playback and must not leak one URL per turn.
    if (currentAudioCleanup) {
      const cleanup = currentAudioCleanup;
      currentAudioCleanup = null;
      try { cleanup(); } catch (_) {}
    }
    onSpeakEnd();
  }

  /* ---- "transmission" color on neural playback -------------------------------------------------
     A subtle atmosphere pass so the crew sounds like a voice coming over the station's comms, not a
     browser <audio> tag. SUBTLE by design — the voice stays fully intelligible; this is seasoning, not a
     walkie-talkie gimmick. Chain: highpass ~120Hz + lowpass ~7kHz (band-limit to a comms channel) →
     a whisper of WaveShaper saturation → a very low-mix ~90ms slapback echo → out. One shared AudioContext,
     created lazily on the first neural play (after a gesture) and reused. Fully guarded: any failure (no
     WebAudio, a browser that won't route a blob through MediaElementSource) falls back to plain <audio>. */
  const TRANSMISSION_FX = true;   // module toggle — set false to ship the neural voice dry
  let fxCtx = null, fxIn = null, fxReady = false, fxBroken = false;
  // A TAP on the chain's output, so the live panel can meter the agent's voice from the SAME signal the
  // speakers get. Its own try/catch: an engine without createAnalyser must lose the meter, never the voice.
  let fxAnalyser = null;
  // a mild tanh-ish curve → gentle harmonic warmth, NOT distortion. `k` small = barely-there.
  function makeSaturationCurve(k) {
    const n = 1024, curve = new Float32Array(n);
    for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; curve[i] = Math.tanh(k * x) / Math.tanh(k); }
    return curve;
  }
  function ensureFxGraph() {
    if (fxCtx && fxCtx.state === 'closed') {
      fxCtx = null; fxIn = null; fxAnalyser = null; fxReady = false; fxBroken = false;
    }
    if (fxReady || fxBroken) return fxReady;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { fxBroken = true; return false; }
      fxCtx = new AC();
      // input node every source connects to → the processing chain → destination.
      fxIn = fxCtx.createGain();
      const hp = fxCtx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 120;
      const lp = fxCtx.createBiquadFilter(); lp.type = 'lowpass';  lp.frequency.value = 7000;
      const sat = fxCtx.createWaveShaper(); sat.curve = makeSaturationCurve(1.6); sat.oversample = '2x';
      const drive = fxCtx.createGain(); drive.gain.value = 0.9;   // trim the tiny level bump saturation adds
      // slapback: a short delayed, low-gain copy summed back in — a hair of "room on the channel".
      const delay = fxCtx.createDelay(0.5); delay.delayTime.value = 0.09;
      const echo = fxCtx.createGain(); echo.gain.value = 0.10;    // whisper-low mix
      const out = fxCtx.createGain(); out.gain.value = 1.0;
      fxIn.connect(hp); hp.connect(lp); lp.connect(sat); sat.connect(drive);
      drive.connect(out);                 // dry (processed) path
      drive.connect(delay); delay.connect(echo); echo.connect(out);   // slapback path
      out.connect(fxCtx.destination);
      // parallel tap — an AnalyserNode reads whatever reaches it and needs no output of its own
      try { fxAnalyser = fxCtx.createAnalyser(); fxAnalyser.fftSize = 1024; out.connect(fxAnalyser); } catch (_) { fxAnalyser = null; }
      fxReady = true;
      return true;
    } catch (_) { fxBroken = true; try { if (fxCtx) fxCtx.close(); } catch (__) {} fxCtx = null; fxIn = null; return false; }
  }
  // route an <audio> element through the FX graph. Returns true if wired; false → caller plays it dry.
  // Each element gets ONE MediaElementSource (creating a second on the same element throws), tracked via _fxSrc.
  function routeThroughFx(a) {
    if (!TRANSMISSION_FX) return false;
    if (!ensureFxGraph()) return false;
    try {
      if (!resumeSpeechContext(fxCtx)) return false;
      if (!a._fxSrc) a._fxSrc = fxCtx.createMediaElementSource(a);
      a._fxSrc.connect(fxIn);
      return true;
    } catch (_) { return false; }   // routing failed → dry playback (the element still outputs normally)
  }

  /* ---- MACHINE SHELL — a persona's cold-metal body (personas.js: ttsShell {metal,digitize,reverb}) --------
     Ultron's voice: a low raspy human (Algenib) pushed through a metal shell. Tuned live in the voicelab and
     ported here VERBATIM so in-game == what was auditioned. Layers, each 0..1:
       metal    → two parallel comb resonators (~278Hz body + ~870Hz sheen) = the metallic ring
       digitize → a bit-depth quantizer (11→4 bits) + a 47Hz ring-mod shimmer = the "synthesized" edge
       reverb   → a synthetic metal-chamber impulse (rings ~950Hz) = voice inside the chassis
     Compression + band-limit (95Hz/8.5k) + a presence peak sit in front. The dry human voice yields as metal
     and digitize rise but never below 0.15 (the human stays underneath). Its own AudioContext; a shell persona
     BYPASSES routeThroughFx. Fully guarded: any failure → the caller's transmission/dry fallback. */
  let shCtx = null, shIn = null, shN = null, shBroken = false;
  let shAnalyser = null;    // the shell chain's own output tap (see fxAnalyser)
  function makeQuantCurve(bits) {
    const n = 4096, c = new Float32Array(n), L = Math.pow(2, bits);
    for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1; c[i] = Math.round(x * L) / L; }
    return c;
  }
  function makeMetalIR(ctx, dur) {
    const sr = ctx.sampleRate, len = Math.max(1, (dur * sr) | 0), buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) { const t = i / sr, env = Math.exp(-t * 5.5), ring = 0.55 + 0.45 * Math.sin(2 * Math.PI * 950 * t + ch * 1.7); d[i] = (Math.random() * 2 - 1) * env * ring * 0.5; } }
    return buf;
  }
  function ensureShellGraph() {
    if (shCtx && shCtx.state === 'closed') {
      shCtx = null; shIn = null; shAnalyser = null; shN = null; shBroken = false;
    }
    if (shN || shBroken) return !!shN;
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) { shBroken = true; return false; }
      shCtx = new AC();
      shIn = shCtx.createGain();
      const comp = shCtx.createDynamicsCompressor();
      comp.threshold.value = -28; comp.knee.value = 18; comp.ratio.value = 7; comp.attack.value = 0.004; comp.release.value = 0.12;
      const hp = shCtx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 95;
      const lp = shCtx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 8500;
      const peak = shCtx.createBiquadFilter(); peak.type = 'peaking'; peak.frequency.value = 2800; peak.Q.value = 1.1; peak.gain.value = 0;
      const delay = shCtx.createDelay(0.05); delay.delayTime.value = 0.0036;
      const fb = shCtx.createGain(); fb.gain.value = 0;
      const mix = shCtx.createGain(); mix.gain.value = 0;
      const delay2 = shCtx.createDelay(0.05); delay2.delayTime.value = 0.00115;
      const fb2 = shCtx.createGain(); fb2.gain.value = 0;
      const mix2 = shCtx.createGain(); mix2.gain.value = 0;
      const rm = shCtx.createGain(); rm.gain.value = 0;
      const osc = shCtx.createOscillator(); osc.type = 'sine'; osc.frequency.value = 47;
      const rmDepth = shCtx.createGain(); rmDepth.gain.value = 1.0;
      osc.connect(rmDepth); rmDepth.connect(rm.gain); osc.start();
      const rmMix = shCtx.createGain(); rmMix.gain.value = 0;
      const quant = shCtx.createWaveShaper(); quant.curve = makeQuantCurve(11); quant.oversample = 'none';
      const qMix = shCtx.createGain(); qMix.gain.value = 0;
      const conv = shCtx.createConvolver(); conv.buffer = makeMetalIR(shCtx, 0.9);
      const revMix = shCtx.createGain(); revMix.gain.value = 0;
      const dry = shCtx.createGain(); dry.gain.value = 1.0;
      const out = shCtx.createGain(); out.gain.value = 0.96;
      shIn.connect(comp); comp.connect(hp); hp.connect(lp); lp.connect(peak);
      peak.connect(dry); dry.connect(out);
      peak.connect(delay); delay.connect(fb); fb.connect(delay); delay.connect(mix); mix.connect(out);
      peak.connect(delay2); delay2.connect(fb2); fb2.connect(delay2); delay2.connect(mix2); mix2.connect(out);
      peak.connect(rm); rm.connect(rmMix); rmMix.connect(out);
      peak.connect(quant); quant.connect(qMix); qMix.connect(out);
      peak.connect(conv); conv.connect(revMix); revMix.connect(out);
      out.connect(shCtx.destination);
      try { shAnalyser = shCtx.createAnalyser(); shAnalyser.fftSize = 1024; out.connect(shAnalyser); } catch (_) { shAnalyser = null; }
      shN = { comb: { fb, mix }, comb2: { fb: fb2, mix: mix2 }, rmMix, quant, qMix, revMix, peak, dry };
      return true;
    } catch (_) { shBroken = true; try { if (shCtx) shCtx.close(); } catch (__) {} shCtx = null; shIn = null; return false; }
  }
  // set the shell amounts from a persona cfg {metal,digitize,reverb} (0..1). Identical math to the voicelab.
  function applyShellAmounts(cfg) {
    if (!shN) return;
    const m = Math.max(0, Math.min(1, +cfg.metal || 0)), d = Math.max(0, Math.min(1, +cfg.digitize || 0)), r = Math.max(0, Math.min(1, +cfg.reverb || 0));
    shN.comb.fb.gain.value = 0.30 + m * 0.35; shN.comb.mix.gain.value = m * 0.34;
    shN.comb2.fb.gain.value = 0.25 + m * 0.35; shN.comb2.mix.gain.value = m * 0.26;
    shN.peak.gain.value = m * 6;
    shN.quant.curve = makeQuantCurve(Math.round(11 - d * 7)); shN.qMix.gain.value = d * 1.0; shN.rmMix.gain.value = d * 0.30;
    shN.revMix.gain.value = r * 1.1;
    shN.dry.gain.value = Math.max(0.15, 1.0 - m * 0.18 - d * 0.60);
  }
  function routeThroughShell(a, cfg) {
    if (!ensureShellGraph()) return false;
    try {
      if (!resumeSpeechContext(shCtx)) return false;
      applyShellAmounts(cfg);
      if (!a._shSrc) a._shSrc = shCtx.createMediaElementSource(a);
      a._shSrc.connect(shIn);
      return true;
    } catch (_) { return false; }
  }

  /* ---- NATURAL — a person in the room, not a radio and not a robot ----------------------------------------
     The machine shell above was tuned for ONE voice: the keyed Algenib station recipe. Run over the built-in
     voices (Kokoro, and the Edge floor they map to) its bit-crusher, 47 Hz ring-mod and comb resonators made
     every one of them sound like a robot — the complaint, by ear, 2026-10-10. Natural keeps the voice itself
     and only finishes it: rumble cut, a little chest, a little presence, the synthetic top end softened, a
     gentle leveller so quiet words don't vanish, and a barely-there small room so it sits in the station
     instead of inside your head. Every move is ≤2 dB; the voice must survive any one of them failing.
     Its own AudioContext and output tap, exactly like the other two chains. */
  let natCtx = null, natIn = null, natAnalyser = null, natReady = false, natBroken = false;
  function makeRoomIR(ctx, dur) {
    const sr = ctx.sampleRate, len = Math.max(1, (dur * sr) | 0), buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / sr;
        lp += 0.35 * ((Math.random() * 2 - 1) - lp);            // one-pole lowpass: walls absorb the top end
        d[i] = lp * Math.exp(-t * 11) * 0.6;
      }
      // a few early reflections (a modest room's walls, ~7-23 ms), slightly different per ear
      [0.007, 0.011, 0.017, 0.023].forEach((at, k) => { const i = Math.round((at + ch * 0.0013) * sr); if (i < len) d[i] += (0.32 - k * 0.06); });
    }
    return buf;
  }
  function ensureNaturalGraph() {
    if (natCtx && natCtx.state === 'closed') { natCtx = null; natIn = null; natAnalyser = null; natReady = false; natBroken = false; }
    if (natReady || natBroken) return natReady;
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { natBroken = true; return false; }
      natCtx = new AC();
      natIn = natCtx.createGain();
      const hp = natCtx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 70; hp.Q.value = 0.707;
      const body = natCtx.createBiquadFilter(); body.type = 'lowshelf'; body.frequency.value = 180; body.gain.value = 1.5;
      const presence = natCtx.createBiquadFilter(); presence.type = 'peaking'; presence.frequency.value = 3200; presence.Q.value = 1.0; presence.gain.value = 1.5;
      const air = natCtx.createBiquadFilter(); air.type = 'highshelf'; air.frequency.value = 8500; air.gain.value = -1.5;
      const comp = natCtx.createDynamicsCompressor();
      comp.threshold.value = -24; comp.knee.value = 12; comp.ratio.value = 2.5; comp.attack.value = 0.012; comp.release.value = 0.25;
      const makeup = natCtx.createGain(); makeup.gain.value = 1.12;
      const room = natCtx.createConvolver(); room.buffer = makeRoomIR(natCtx, 0.45);
      const roomMix = natCtx.createGain(); roomMix.gain.value = 0.06;
      const out = natCtx.createGain(); out.gain.value = 1.0;
      natIn.connect(hp); hp.connect(body); body.connect(presence); presence.connect(air); air.connect(comp); comp.connect(makeup);
      makeup.connect(out);
      makeup.connect(room); room.connect(roomMix); roomMix.connect(out);
      out.connect(natCtx.destination);
      try { natAnalyser = natCtx.createAnalyser(); natAnalyser.fftSize = 1024; out.connect(natAnalyser); } catch (_) { natAnalyser = null; }
      natReady = true;
      return true;
    } catch (_) { natBroken = true; try { if (natCtx) natCtx.close(); } catch (__) {} natCtx = null; natIn = null; return false; }
  }
  function routeThroughNatural(a) {
    if (!ensureNaturalGraph()) return false;
    try {
      if (!resumeSpeechContext(natCtx)) return false;
      if (!a._natSrc) a._natSrc = natCtx.createMediaElementSource(a);
      a._natSrc.connect(natIn);
      return true;
    } catch (_) { return false; }
  }

  /* ---- which chain a clip plays through ----------------------------------------------------------------------
     A Settings choice (LOOK & SOUND › SPOKEN VOICE › EFFECT), saved per app/browser. Unset = AUTO: every voice
     wears the effect it was made for — the keyed Algenib station recipe keeps its locked machine shell
     (Andrew, 2026-07-12), the built-in voices play natural. A chosen effect applies to every voice. The chain is
     resolved from the engine that ACTUALLY answered (the sidecar's X-Voice-Provider), and pinned for the whole
     reply: a one-sentence provider blip onto the Edge floor must not change the effect mid-reply. */
  const VOICE_EFFECT_KEY = 'starnet.voice.effect.v1';
  const VOICE_EFFECTS = ['natural', 'comms', 'machine'];
  function voiceEffect() {
    try { const v = String(localStorage.getItem(VOICE_EFFECT_KEY) || '').trim(); return VOICE_EFFECTS.indexOf(v) >= 0 ? v : ''; } catch (_) { return ''; }
  }
  function setVoiceEffect(v) {
    const want = VOICE_EFFECTS.indexOf(String(v || '')) >= 0 ? String(v) : '';
    // A failed save must reach the picker (it throws); never paint an effect that was not stored.
    if (want) localStorage.setItem(VOICE_EFFECT_KEY, want); else localStorage.removeItem(VOICE_EFFECT_KEY);
    try { armAudio(); } catch (_) {}   // inside the click: the newly needed chain starts running
    return { effect: want || 'auto', appliesOn: 'the next spoken reply' };
  }
  // Also takes a reply's pinned local engine ('local-kokoro' | 'edge'): a request locked to it is only ever served
  // by that engine, so a clip whose header is unreadable is still that engine, never the keyed recipe.
  function engineOf(servedBy) {
    const s = String(servedBy || '').toLowerCase();
    return s === 'local-kokoro' ? 'kokoro' : (s === 'edge' || s.indexOf('edge:') === 0) ? 'edge' : 'keyed';
  }
  function effectFor(engine) {
    return voiceEffect() || (engine === 'keyed' ? 'machine' : 'natural');
  }
  let lastChain = '';       // what the most recent clip ACTUALLY routed through ('natural'|'comms'|'machine'|'dry')

  // play an audio blob (mp3/wav), wiring start/end into the same speaking-state + loop hooks as the
  // browser path. playbackRate gives the per-personality pacing (Gemini TTS takes no speed param).
  // deep=true disables pitch-preservation, so a sub-1 rate lowers PITCH along with pace — the character-
  // voice register (persona ttsDeep). Vendor-prefixed setters for older engines; all guarded.
  // `effect` is the resolved chain name; `shell` the machine-shell amounts that chain uses.
  function playBlob(blob, onEnd, volume, onFail, rate, deep, shell, onStarted, effect) {
    let url = null, a = null, done = false, watchdog = null;
    const cleanup = () => {
      done = true; // cancellation also fences a late rejected play() promise
      clearTimeout(watchdog); watchdog = null;
      // Silence the element itself: a stalled clip that later resumes (its audio graph woke on a gesture) would
      // otherwise play OVER its own retry.
      if (a) { a.onloadedmetadata = null; a.ondurationchange = null; if (!a.ended) { try { a.pause(); } catch (_) {} } }
      if (a) { a.onplay = null; a.onended = null; a.onerror = null; }
      if (url) { try { URL.revokeObjectURL(url); } catch (_) {} url = null; }
      if (currentAudio === a) currentAudio = null;
      if (currentAudioCleanup === cleanup) currentAudioCleanup = null;
    };
    const endOk = () => { if (done) return; done = true; cleanup(); onSpeakEnd(); onEnd && onEnd(); };
    const endFailed = error => {
      if (done) return;
      done = true;
      cleanup();
      // A decode error may arrive after `onplay`; always leave speaking + metering before advancing.
      onSpeakEnd();
      if (onFail) onFail(error || (a && a.error) || new Error('media playback failed'));
      else if (onEnd) onEnd();
    };
    try {
      stopAudio();
      url = URL.createObjectURL(blob);
      a = new Audio(url); currentAudio = a;
      currentAudioCleanup = cleanup;
      a.volume = (volume == null ? 1 : volume);
      if (rate && rate > 0) a.playbackRate = Math.max(0.5, Math.min(2, rate));
      if (deep) { try { a.preservesPitch = false; } catch (_) {} try { a.webkitPreservesPitch = false; } catch (_) {} try { a.mozPreservesPitch = false; } catch (_) {} }
      // add the station "transmission" color (guarded; dry playback if WebAudio routing fails). When routed
      // through WebAudio, crossOrigin must be set before load for some engines — the blob is same-origin so
      // this is a no-op, but harmless. Routing an element captures its output into the graph → the element's
      // own output goes silent, so ONLY route when the graph actually wires up.
      // A persona with a machine shell (Ultron) routes through the shell and SKIPS the transmission color; if
      // the shell graph can't wire, fall back to transmission (best-effort) rather than nothing.
      // remember WHICH chain took this element — that chain's tap is what the live meter reads.
      // A natural clip whose chain cannot wire plays DRY, never through a harsher chain it did not ask for.
      const want = effect || (shell ? 'machine' : 'comms');
      if (want === 'natural') {
        if (routeThroughNatural(a)) { outAnalyser = natAnalyser; lastChain = 'natural'; }
        else { outAnalyser = null; lastChain = 'dry'; }
      } else if (want === 'machine' && shell && routeThroughShell(a, shell)) { outAnalyser = shAnalyser; lastChain = 'machine'; }
      else if (routeThroughFx(a)) { outAnalyser = fxAnalyser; lastChain = 'comms'; }
      else { outAnalyser = null; lastChain = 'dry'; }   // dry playback: no tap, so the meter reports nothing rather than lying
      // PLAYBACK WATCHDOG: an element captured into a WebAudio graph that suspends (device change, WebKit) can
      // go silent and never fire ended/error — the queue then waited forever. Re-armed once the length is known.
      const armWatchdog = () => {
        if (done) return;
        clearTimeout(watchdog);
        const len = a && isFinite(a.duration) && a.duration > 0 ? a.duration / (a.playbackRate || 1) : PLAY_MAX_S;
        watchdog = setTimeout(() => endFailed(Object.assign(new Error('playback stalled'), { name: 'PlaybackStalled' })), len * 1000 + PLAY_GRACE_MS);
      };
      a.onloadedmetadata = armWatchdog;
      a.ondurationchange = () => { if (watchdog) armWatchdog(); };   // a streamed clip learns its length late
      a.onplay = () => { armWatchdog(); onSpeakStart(); if (onStarted) onStarted(); };
      a.onended = endOk;
      // Preserve the media error for bounded playback recovery and an attributed interruption.
      a.onerror = () => endFailed(a.error);
      const p = a.play();
      if (p && p.catch) p.catch(err => {
        if (done) return;
        // browser still blocking audio (no gesture yet) → tell the user instead of going silently quiet
        if (err && err.name === 'NotAllowedError') setStatus('tap anywhere to turn on the agent\'s voice');
        endFailed(err);
      });
    } catch (error) { endFailed(error); }
  }

  /* Browsers block programmatic <audio> playback until the page has had a user gesture — so right after a
     hard refresh the agent's FIRST spoken reply can come back SILENT (the audio plays seconds after you
     typed, not tied to that gesture). Unlock the audio path on the first gesture with a muted, valid silent
     WAV play, so the neural voice always plays. Idempotent; runs exactly once. */
  let audioArmed = false;
  // Capturing an element into a stopped graph silences its native output and may prevent
  // ended/error forever. Recover best-effort, but leave this element dry until it is running.
  function resumeSpeechContext(ctx) {
    if (!ctx) return false;
    if (ctx.state === 'running') return true;
    if (ctx.state === 'suspended' || ctx.state === 'interrupted') {
      try { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); } catch (_) {}
    }
    return ctx.state === 'running';
  }
  function silentWav() {
    const n = 8, b = new ArrayBuffer(44 + n), v = new DataView(b);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 8000, true); v.setUint32(28, 8000, true);
    v.setUint16(32, 1, true); v.setUint16(34, 8, true); w(36, 'data'); v.setUint32(40, n, true);
    for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);   // unsigned-8-bit silence
    return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
  }
  function armAudio() {
    // Build the voice's effect graphs INSIDE a user gesture so they start running: created later (at the first
    // reply) they start suspended, and the opening sentence played dry — without the station shell — so the
    // reply's first words sounded like a different voice. Only while the speaker is on; idempotent.
    if (speaker.isOn()) {
      try {
        const chosen = voiceEffect();
        if (chosen !== 'machine' && chosen !== 'comms') ensureNaturalGraph();          // natural or AUTO
        if (chosen === 'machine' || !chosen) { const cfg = ttsConfig(); if (cfg && cfg.shell) ensureShellGraph(); }
        if (chosen === 'comms' && TRANSMISSION_FX) ensureFxGraph();
      } catch (_) {}
    }
    resumeSpeechContext(fxCtx); resumeSpeechContext(shCtx); resumeSpeechContext(natCtx);
    if (audioArmed) return; audioArmed = true;
    try { const u = silentWav(); const a = new Audio(u); a.volume = 0; const p = a.play(); if (p && p.catch) p.catch(() => {}); setTimeout(() => { try { URL.revokeObjectURL(u); } catch (_) {} }, 1000); } catch (_) {}
    try { if (typeof SFX !== 'undefined' && SFX.boot) SFX.boot(); } catch (_) {}   // also resume the SFX audio context
  }

  /* ======================================================================
     SPEAK QUEUE — stream the reply sentence-by-sentence so the FIRST words play while the rest is still
     being generated/synthesized (kills the multi-second "dead air" before the agent talks). Chunks are
     synthesized one-ahead but ALWAYS played in order. Every job carries its REPLY (a handle from voice-state.js's
     registry: chat.js opens one at send, speak()/mutter() their own), so a cancel names the replies it ends and
     dead(job) is the one test every async step makes; other replies keep their place in the ONE FIFO. draining()
     (some reply audible) holds across every fetch gap, so the hands-free mic can't re-open into the agent's voice. */
  const registry = VoiceState.replies(recordSpeechEvent);
  const dead = job => job.reply.state === 'cancelled';
  const draining = () => registry.audible();
  let jobs = [];          // queued pieces: { text, reply, chunk, voice, queuedAt, result(Promise), ac(AbortController) }
  let preferLocalTts = false;
  /* Which built-in voice speaks. Saved per station; empty falls back to the engine's default (male).
     Read at SPEAK time, not cached, so changing it in Settings takes effect on the very next line. */
  const LOCAL_VOICE_KEY = 'starnet.liveVoice.localVoice.v1';
  const AGENT_VOICE_KEY = 'starnet.liveVoice.agentVoice.v1:';
  function currentAgentId() {
    try {
      const bound = typeof VoiceLive !== 'undefined' && VoiceLive.boundSessionId ? VoiceLive.boundSessionId() : null;
      const ws = typeof Workstreams !== 'undefined' ? (bound ? Workstreams.get(bound) : Workstreams.active()) : null;
      return String(ws && ws.agentId || 'agent');
    } catch (_) { return 'agent'; }
  }
  function voiceChoice(agentId) {
    try { return String(localStorage.getItem(agentId ? AGENT_VOICE_KEY + encodeURIComponent(agentId) : LOCAL_VOICE_KEY) || '').trim(); } catch (_) { return ''; }
  }
  function localVoiceId(agentId) {
    return voiceChoice(agentId) || voiceChoice('');
  }
  /* (org P21 wire) a stored voice is an engine id ('af_heart'); the VOICE FOR picker names it by its catalogue label ('HEART').
     Anything else that shows a choice (the dossier's VOICE row) names it with the picker's word: the labels the sidecar last
     reported (VoiceLive.voices remembers them), else the id without its language/sex prefix, uppercased — which is every label
     the shipped catalogue has. */
  const voiceLabels = new Map();
  function rememberVoiceLabels(list) {
    (Array.isArray(list) ? list : []).forEach(v => { if (v && v.id && v.label) voiceLabels.set(String(v.id), String(v.label)); });
  }
  function voiceLabel(id) {
    const v = String(id || '').trim();
    if (!v) return '';
    return voiceLabels.get(v) || v.replace(/^[a-z]{2}_/, '').toUpperCase();
  }
  function setVoiceChoice(id, agentId) {
    const want = String(id || '').trim();
    const key = agentId ? AGENT_VOICE_KEY + encodeURIComponent(agentId) : LOCAL_VOICE_KEY;
    // Storage failures must reach the picker; never paint an assignment that was not saved.
    if (want) localStorage.setItem(key, want); else localStorage.removeItem(key);
    return { voice: want, appliesOn: 'the next spoken reply or new Live Voice session' };
  }
  function microphoneHelp() {
    const desktop = !!(window.__TAURI__ || window.__TAURI_INTERNALS__);
    const mac = /Mac/i.test(navigator.platform || navigator.userAgent || '');
    return desktop && mac
      ? 'Microphone blocked — enable StarNet in System Settings → Privacy & Security → Microphone, then quit and reopen StarNet. If it is missing or still blocked, install the latest StarNet build.'
      : desktop ? 'Microphone blocked — allow microphone access for desktop apps in your system privacy settings, then try again.'
        : 'Microphone blocked — allow microphone access for this page in your browser, then try again.';
  }
  // A Live Voice room pins each agent's identity when it first joins the conversation, then pins whichever
  // engine actually serves the first audible chunk (Kokoro or its mapped Edge floor). Without both locks,
  // every streamed sentence independently reread Settings and retried the ladder, so one transient model
  // failure could make the same reply alternate between two people. A locked engine may miss a chunk, but
  // it may never impersonate another speaker mid-session.
  let sessionDefaultVoice = '';
  let sessionVoices = new Map();
  function speechVoice(agentId) {
    if (preferLocalTts && sessionVoices.has(agentId)) return sessionVoices.get(agentId);
    const override = voiceChoice(agentId);
    const selected = { agentId, local: preferLocalTts || !!override,
      id: override || (preferLocalTts ? sessionDefaultVoice : localVoiceId()), engine: '' };
    if (preferLocalTts) sessionVoices.set(agentId, selected);
    return selected;
  }
  function setLocalTts(value) {
    const next = !!value;
    if (next && !preferLocalTts) {
      sessionDefaultVoice = localVoiceId();
      sessionVoices.clear();
    } else if (!next) {
      sessionDefaultVoice = '';
      sessionVoices.clear();
    }
    preferLocalTts = next;
    if (next) speechVoice(currentAgentId());
  }
  let playIdx = 0;        // next job to PLAY
  let synthIdx = 0;       // next job to begin SYNTHESIZING (runs ahead of playIdx for prefetch)
  let playing = false;    // a chunk is currently playing (serializes playback)
  const MAX_INFLIGHT = 2;        // synth at most this many chunks ahead of playback
  const TTS_CHUNK_MAX = 1000;
  const TTS_TIMEOUT_MS = 30000;              // one SENTENCE's deadline: every attempt and retry of it spends this budget
  const TTS_DEADLINE_GRACE_MS = 2000;        // the desk's own ceiling sits this far past the deadline it sends: the sidecar answers first
  const TTS_MIN_RETRY_BUDGET_MS = 1000;      // a timeout with less than this left of the sentence's deadline is not retried
  const TTS_FIRST_LOCAL_TIMEOUT_MS = 90000;  // the first local-engine request may be loading its model
  const PLAY_MAX_S = 120;                    // playback watchdog when the clip reports no duration
  const PLAY_GRACE_MS = 8000;                // slack past the clip's own length before a playback counts as stalled    // keep each synth call under the sidecar's 1200-char cap

  // the play head passed every live job: empty the queue; the station bed comes back once nothing is audible
  function settle() { jobs = []; playIdx = 0; synthIdx = 0; playing = false; if (!draining()) duckSfx(false); }
  const idle = () => !playing && !jobs.some((job, i) => i >= playIdx && !dead(job));

  // One attempt returns audio, a recoverable/terminal failure, or an intentional cancellation.
  // The sidecar owns credentials and the engine ladder. startSynth owns bounded retries/cold-off;
  // pumpPlay owns the ordered outcome. Diagnostics contain operational metadata, never spoken text.
  function synthOnce(job) {
    const cred = ttsCred(), cfg = ttsConfig();
    job.attempt = (job.attempt || 0) + 1;
    const ac = new AbortController(); job.ac = ac;
    // ONE DEADLINE PER SENTENCE, not per attempt: the budget starts with the first attempt and every retry spends
    // what is left of it. The sidecar caps each leg of its ladder by what remains (deadlineMs), so it answers with
    // a typed outcome BEFORE this ceiling — which stays as the backstop for a sidecar that never answers. The first
    // local request may load a model, so it gets the longer budget.
    if (!job.deadlineAt) job.deadlineAt = clockNow() + (job.voice.local && !job.voice.engine ? TTS_FIRST_LOCAL_TIMEOUT_MS : TTS_TIMEOUT_MS);
    const left = Math.max(0, job.deadlineAt - clockNow());
    let timedOut = false;
    const ceiling = setTimeout(() => { timedOut = true; try { ac.abort(); } catch (_) {} }, left + TTS_DEADLINE_GRACE_MS);
    return fetch('/api/tts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: ac.signal,
      body: JSON.stringify({
        key: cred.key, keyProvider: cred.provider, preferProvider: runProvider(),
        text: job.text, model: cfg.model, voice: cfg.voice, style: cfg.style,
        // the sidecar owns the voice (speech-ladder.js): it reads the persona and the surface; model, voice and style
        // above are for an older sidecar only. pin = the engine that spoke this reply's first sentence (one continuity rule)
        persona: activePersonaId || 'station', surface: job.voice.local ? 'live' : 'desk', pin: job.voice.engine || '',
        local: job.voice.local,
        localVoice: job.voice.id,
        localEngine: job.voice.engine,
        // a built-in voice is PACED by the engine (Kokoro takes a speed); stretching its clip in the browser
        // instead (playbackRate with pitch preserved) smears it into a phasey, robotic texture.
        speed: job.voice.local ? cfg.speed * (job.reply.speedMul || 1) : cfg.speed,
        // what is left of this sentence's deadline (a body field, not a header: a header would need a CORS preflight
        // an older sidecar does not allow, and that would cost the desktop page every sentence)
        deadlineMs: Math.max(1, Math.round(left))
      })
    }).then(async r => {
      if (!dead(job) && !job.voice.engine) {
        // the engine that spoke the first sentence owns the reply (Live: the session), every later sentence is pinned to it
        const servedBy = String(r.headers.get('X-Voice-Provider') || '').toLowerCase();
        const engine = servedBy === 'local-kokoro' ? 'local-kokoro' : (servedBy.indexOf('edge:') === 0 ? 'edge'
          : (!job.voice.local && /^(openrouter|gemini|openai)$/.test(servedBy) ? servedBy : ''));
        if (engine) {
          job.voice.engine = engine;
          // The first request runs alone until it establishes the speaker. Resume normal prefetch now.
          pumpSynth();
        }
      }
      const ct = r.headers.get('Content-Type') || '';
      if (r.ok && ct.indexOf('audio') === 0) { const blob = await r.blob(); if (blob && blob.size) return { kind: 'neural', blob, engine: engineOf(r.headers.get('X-Voice-Provider') || job.voice.engine) }; }
      // the route's 200 envelope ({fallback, reason, outcome}); a refused reply with none is read by the shared classifier
      let j = null;
      try { j = await r.json(); } catch (_) { j = null; }
      const v = verdictOf(j, r);
      if (!dead(job)) recordSpeechEvent('synthesis_failure', { reply: job.reply.id, chunk: job.chunk, attempt: job.attempt, httpStatus: r.status, code: v.code, terminal: v.terminal, engine: v.engine, source: v.source });
      return { kind: 'fail', reason: v.reason || v.code, verdict: v };
    }).catch(e => {
      if (e && e.name === 'AbortError' && dead(job)) return { kind: 'skip' };   // its reply was cancelled — stay silent
      const v = timedOut ? clientVerdict('timeout', false, 'no answer within the sentence deadline') : clientVerdict('network', false, 'network: ' + ((e && e.message) || e));
      if (!dead(job)) recordSpeechEvent('synthesis_failure', { reply: job.reply.id, chunk: job.chunk, attempt: job.attempt, code: v.code, terminal: false, engine: 'station', source: 'client' });
      return { kind: 'fail', reason: v.reason, verdict: v };
    }).finally(() => clearTimeout(ceiling));
  }
  function startSynth(job) {
    if (job.result) return;
    // always ask the sidecar — it owns the tier ladder and decides what it can serve. The cold-off exists so
    // a DEAD provider isn't hammered once per sentence, but it must NEVER guillotine a reply that is ALREADY
    // SPEAKING: one transient blip on the second chunk used to skip every remaining chunk's round-trip, so the
    // agent stopped dead after its opening words ("it only says the first word", reported 2026-07-28). While a
    // reply is mid-flight we keep asking until THIS reply has failed MID_REPLY_GIVEUP times in a row; only then
    // does the cold-off apply to it. A reply that has not yet attempted anything (reply.tried false — i.e. its
    // OPENING chunk) honors only the LONG cold-off (a terminal verdict: no credential, an empty wallet, a refusal).
    // A transient 4s cold-off left by the PREVIOUS reply must not pre-fail this one: that cut the next reply before
    // it began (2026-10-01 "voice completely absent since 0.10.0"). One opening request per reply is not hammering.
    // Once THIS reply has failed MID_REPLY_GIVEUP chunks in a row, the rest of it stays quiet whatever the clock
    // says: re-asking a dead provider every sentence (3 attempts each, up to 30s apiece) kept the reply 'speaking'
    // for minutes with no audio. The next reply starts fresh.
    const reply = job.reply;
    if ((reply.tried && reply.fails >= MID_REPLY_GIVEUP) || (!reply.tried && terminalColdHolds())) { job.result = Promise.resolve({ kind: 'fail', reason: 'cooldown' }); return; }
    reply.tried = true;
    // Two retries for a TRANSIENT verdict (a timeout, a dropped connection, a 5xx, a rate limit) — a single provider
    // blip must cost a beat of latency, not a whole sentence of the reply. A TERMINAL verdict (no credential, an empty
    // wallet, a refused token, a code this desk does not know) is never retried: it will not fix itself in seconds.
    // A timeout that spent the sentence's whole deadline is not retried either (the budget is per sentence).
    // A job whose reply was cancelled is never retried. The retries are SPACED (RETRY_GAP_MS): fired
    // instantly, all three attempts of every chunk in flight landed inside the same blip, so a 300 ms 429 window
    // failed the two prefetched opening chunks and MID_REPLY_GIVEUP silenced the whole reply (sweep 2026-10-20).
    const budgetLeft = () => job.deadlineAt ? job.deadlineAt - clockNow() : Infinity;
    const retry = gap => res => (res.kind === 'fail' && retryableVerdict(res.verdict) && !dead(job)
        && !(res.verdict.code === 'timeout' && budgetLeft() < TTS_MIN_RETRY_BUDGET_MS))
      ? (job.recovering = true, new Promise(r => setTimeout(r, Math.max(gap, res.verdict.retryAfterMs || 0))).then(() => (dead(job) ? { kind: 'skip' } : synthOnce(job)))) : res;
    job.result = synthOnce(job)
      .then(retry(RETRY_GAP_MS[0]))
      .then(retry(RETRY_GAP_MS[1]))
      .then(res => {
        job.recovering = false;
        if (dead(job)) return { kind: 'skip' };
        if (res.kind === 'neural') { reply.fails = 0; noteNeuralOk(); pumpSynth(); return res; }
        if (res.kind === 'skip') return res;   // its reply was cancelled — not a failure
        reply.fails++;
        // cool the neural path off briefly (noteFallback lengthens this for a terminal verdict); never latch.
        neuralColdUntil = clockNow() + NEURAL_COLD_MS; neuralColdTerminal = false; neuralColdStale = false;
        console.warn('[voice] neural TTS recovery exhausted:', res.verdict ? res.verdict.code : '', res.reason);
        if (res.verdict) noteFallback(res.verdict);
        return res;
      });
  }

  function pumpSynth() {
    // No new prefetch while a chunk of this reply waits on a spaced retry: a dead provider must still cost two
    // sentences of attempts, not a third one started before the second's exhaustion lands (the play head itself
    // still starts the chunk it reaches; a recovered chunk resumes the prefetch above).
    for (let i = playIdx; i < synthIdx; i++) if (jobs[i] && jobs[i].recovering && !dead(jobs[i])) return;
    const next = jobs[synthIdx];
    // Live's first sentence runs alone until it names the engine the session is pinned to. A keyed reply keeps its prefetch
    // (gapless playback): its second sentence may already be in flight unpinned; every sentence after the first lands is pinned
    const limit = next && next.voice.local && !next.voice.engine ? 1 : MAX_INFLIGHT;
    while (synthIdx < jobs.length && (synthIdx - playIdx) < limit) { const job = jobs[synthIdx++]; if (!dead(job)) startSynth(job); }
  }

  const speechDiagnostics = [];
  let interruptionMessage = '';
  // one ring of speech events; an event names its reply by id and a chunk by its index in it, never by its words
  function recordSpeechEvent(reason, details) {
    const event = Object.assign({ at: Date.now(), reason }, details || {});
    speechDiagnostics.push(event); if (speechDiagnostics.length > 100) speechDiagnostics.shift();
    console.warn('[voice] speech event', event);
    coordinatorEvent('onSpeechEvent', event);
    return event;
  }
  function showInterruption(message) {
    interruptionMessage = message;
    let el = document.getElementById('voice-interruption');
    if (!el && toggleBtn && toggleBtn.parentNode && document.createElement) {
      el = document.createElement('span'); el.id = 'voice-interruption';
      el.setAttribute('role', 'status'); el.setAttribute('aria-live', 'polite');
      // the note is a fact about the LAST spoken reply, not a standing alarm: a click puts it away
      el.setAttribute('data-tip', 'dismiss'); el.addEventListener('click', () => showInterruption(''));
      el.tabIndex = 0; el.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ' || e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); showInterruption(''); if (toggleBtn.focus) toggleBtn.focus(); } });
      toggleBtn.parentNode.appendChild(el);
    }
    if (el) { el.textContent = message; el.hidden = !message; }
    reflectToggle();
    if (message) coordinatorEvent('onSpeechInterrupted', { message });
  }
  /* Speaker off: a note about speech is moot — and nothing else would ever put it away. Only a new SPOKEN reply
     (or a click) clears it, and a muted station opens none, so a note raised in Local Live stayed under the
     COMMS keys for good once ending the call restored the mute (2026-10-15 report). setSpeaker calls this on EVERY
     transition that leaves the speaker off, whichever writer made it: the key, /voice off, a session giving it back. */
  function speakerOffClearsNote() { if (interruptionMessage) showInterruption(''); }
  // autoplay refused: every later sentence would fail too, so the reply is cancelled (playback_blocked) and says why
  function failReply(job, error) {
    if (dead(job)) return;
    recordSpeechEvent('playback_error', { reply: job.reply.id, chunk: job.chunk, characters: job.text.length,
      code: String(error && (error.name || error.code) || 'unavailable') });
    cancel([job.reply], 'playback_blocked');
    showInterruption('Speech interrupted — audio playback failed. Full reply remains in chat.');
  }
  /* One sentence that survived no retry is SKIPPED, never the whole reply. Stopping the reply here (0.11.1 →
     0.12.5) bumped the old global reply token, so every later sentence chat.js streamed was dropped: one provider
     blip silenced the agent for the rest of the turn — and, via the cold-off, the next turn too (2026-10-01
     customer report "voice completely absent since 0.10.0"). The reply text is in COMMS; the notice says
     exactly what was lost, and the next sentence gets its own fresh attempt. */
  function skipChunk(stage, job, error, advance) {
    if (dead(job)) return;
    recordSpeechEvent(stage, { reply: job.reply.id, chunk: job.chunk, characters: job.text.length, skipped: true,
      code: String(error && (error.name || error.code) || 'unavailable') });
    showInterruption(error && error.name === 'cooldown'
      ? 'Voice unavailable for the rest of this reply — full reply remains in chat.'
      // the note names what failed (the verdict's words), so it agrees with the tooltip and the sidecar's outcome
      : 'A sentence couldn’t be spoken — ' + (stage === 'playback_error' ? 'audio playback failed'
        : (error && error.verdict ? speechSays(error.verdict) : 'voice synthesis failed')) + '. Full reply remains in chat.');
    advance();
  }
  function pumpPlay() {
    if (playing) return;
    while (playIdx < jobs.length && dead(jobs[playIdx])) playIdx++;   // a cancelled reply's jobs are passed over, never played
    if (playIdx >= jobs.length) { settle(); return; }
    const job = jobs[playIdx], reply = job.reply;
    if (!job.result) { startSynth(job); if (synthIdx <= playIdx) synthIdx = playIdx + 1; }
    playing = true;
    pumpSynth();   // keep the prefetch window full while this chunk plays
    job.result.then(res => {
      if (dead(job)) return;   // cancelled: the cancel already moved the play head on — touching `playing` here could free another reply's chunk mid-play (double-play)
      // the chunk left the queue: the play head moves on, and a closed reply whose last chunk this was is DONE
      const advance = () => { playing = false; playIdx++; registry.played(reply); finish(reply); pumpPlay(); };
      if (res.kind === 'neural') {
        const cfg = ttsConfig();
        const rate = res.engine === 'kokoro' ? 1 : cfg.speed * (reply.speedMul || 1);
        if (!reply.effect) reply.effect = effectFor(res.engine);
        const effect = reply.effect;
        let attempts = 0;
        const play = () => {
          if (dead(job)) return;
          attempts++;
          playBlob(res.blob, () => { if (!dead(job)) advance(); }, reply.volume, error => {
            if (dead(job)) return;
            recordSpeechEvent('playback_error', { reply: reply.id, chunk: job.chunk, attempt: attempts,
              code: String(error && (error.name || error.code) || 'media_error') });
            const blocked = !!(error && error.name === 'NotAllowedError');
            if (attempts < 2 && !blocked) play();
            else if (reply.aside) advance();
            // Autoplay blocked = every later sentence would fail too: cancel the reply and say so. Anything else
            // is this one clip — skip it and keep speaking (see skipChunk).
            else if (blocked) failReply(job, error);
            else skipChunk('playback_error', job, error, advance);
          }, rate, cfg.deep, cfg.shell, () => {
            if (!dead(job) && !reply.aside) coordinatorEvent('onTiming', { audioStartMs: Math.max(0, Date.now() - job.queuedAt) });
          }, effect);
        };
        play();
      } else if (res.kind === 'fail') {
        if (reply.aside) advance(); // optional aside must not cancel the requested reply
        else skipChunk('synthesis_failure', job, res.reason === 'cooldown' ? { name: 'cooldown' } : (res.verdict ? { code: res.verdict.code, verdict: res.verdict } : null), advance);
      }
      else { advance(); }
    });
  }
  // Closed and drained: DONE. The queue settles before the heartbeat (endReply's onDone, else the hands-free re-arm)
  // fires — exactly once per reply — so the re-arm only ever sees what is still talking, never this reply.
  function finish(reply) {
    if (!registry.done(reply)) return;
    if (idle()) settle();
    heartbeat(reply);
  }
  function heartbeat(reply) {
    if (!registry.beat(reply)) return;
    try { (reply.onDone || onReplyEnded)(); } catch (e) { console.warn('[voice] reply heartbeat threw', e); }
  }
  // Cancel these replies NOW (reply_cancelled once each); their jobs are aborted and passed over, others keep their place.
  // The teardown precedes the heartbeat, and every cancel fires it: a mute mid-reply can't wedge hands-free (2f7b280c).
  function cancel(list, cause) {
    const hit = list.filter(reply => registry.cancel(reply, cause));
    for (const job of jobs) if (job.ac && dead(job)) { try { job.ac.abort(); } catch (_) {} }
    if (playing && dead(jobs[playIdx])) { playing = false; playIdx++; stopAudio(); }   // the chunk on the speaker was theirs
    if (idle()) { stopAudio(); settle(); } else pumpPlay();
    for (const reply of hit) heartbeat(reply);
    return hit;
  }

  /* ---- PRODUCER API ---- a spoken reply is a handle (voice-state.js): openReply({owner, agentId}) at send — chat.js
     opens it synchronously, so nothing between a send and its first chunk can lose it — then speakChunk(handle, text,
     voiceId) per sentence and endReply(handle, onDone). Optional delivery: {volume, speedMul}. The record keeps this
     reply's synthesis pins: voice, effect (chain), fails/tried (MID_REPLY_GIVEUP), chunks, onDone, aside (mutter). */
  function open(opts) {
    opts = opts || {};
    return Object.assign(registry.open(opts), { voice: null, effect: '', fails: 0, tried: false, chunks: 0, onDone: null, aside: false, lastSpokenNorm: '', volume: opts.volume, speedMul: opts.speedMul });
  }
  function openReply(opts) { return open(opts).handle; }
  // A chunk that cannot join an OPEN reply — no handle, a cancelled reply, one already closed — is dropped with a
  // typed event (dropped_after_cancel), never in silence and never with a throw inside the producer's stream.
  function speakChunk(handle, text, voiceId) {
    const reply = registry.of(handle);
    if (reply && reply.state === 'open' && !speaker.isOn()) cancel([reply], 'speaker_off');   // a muted speaker says nothing: the reply ends, typed
    if (!registry.offer(reply, text)) return;
    if (voiceId) activeVoiceId = voiceId;
    const clean = speakable(text);
    const body = reply.aside ? clean.slice(0, 80) : clean;
    if (!body.trim()) return;
    // Consecutive identical sentence de-dupe (prevents LLM repetition loops from being read twice aloud).
    const normChunk = body.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (!reply.aside && normChunk && normChunk.length >= 12 && normChunk === reply.lastSpokenNorm) return;
    reply.lastSpokenNorm = normChunk;
    const opening = !reply.audible;
    if (opening && interruptionMessage) showInterruption(''); // a new reply gets a fresh outcome
    const agentId = String(reply.agentId || currentAgentId());
    if (!reply.voice || reply.voice.agentId !== agentId) reply.voice = speechVoice(agentId);
    if (!reply.aside) coordinatorEvent('onAssistant', { text: body, opening });
    const pieces = splitForTts(body, TTS_CHUNK_MAX).filter(seg => seg && seg.trim());
    registry.queue(reply, pieces.length);   // AUDIBLE from here until the reply ends
    for (const seg of pieces) jobs.push({ text: seg, reply, chunk: reply.chunks++, voice: reply.voice, queuedAt: Date.now(), result: null, ac: null });
    pumpSynth(); pumpPlay();
  }
  // the producer is done: the reply ends once its last queued chunk played (closing an ended reply does nothing)
  function endReply(handle, onDone) {
    const reply = registry.of(handle);
    if (!registry.close(reply)) return;
    reply.onDone = typeof onDone === 'function' ? onDone : null;
    finish(reply);
    pumpPlay();
  }
  // public one-shot: a whole line as its own reply, queued FIFO behind whatever is speaking. A streamed reply still
  // open keeps its own heartbeat, so the line never ends it early or re-opens the mic over the rest of it.
  function speak(text, voiceId) { if (speaker.isOn()) { const handle = openReply(); speakChunk(handle, text, voiceId); endReply(handle); } }
  function cancelReply(handle, cause) { const reply = registry.of(handle); return !!reply && cancel([reply], cause).length > 0; }

  // Cut speech NOW. 'audible' (the default) cancels every reply with speech queued or playing; 'all' also cancels the
  // replies still thinking (a session, a call or the speaker ending). Every cancel names its cause (CANCEL_CAUSES).
  function stopSpeaking(scope, cause, details) {
    cause = VoiceState.isCancelCause(cause) ? cause : 'user_stop';
    if (talking() || cause === 'microphone_activity') recordSpeechEvent(cause, details);   // the stop itself, with its measurements
    const all = scope === 'all';
    cancel(registry.live().filter(reply => all || reply.audible), cause);
  }

  /* FIRST-TOOL SPOKEN ACK (V-ACK): when a spoken/hands-free run starts doing real tool work before
     uttering prose, bridge the dead air with one short, prewarmed, in-character acknowledgment. Plays
     as an optional aside so it never alters the transcript, never cancels the real reply on failure,
     and fires at most once per runId while an interactive spoken reply for that agent is open. */
  const TOOL_ACKS = {
    professional: 'Checking that now.',
    warm: 'Let me check.',
    crisp: 'On it.',
    sarcastic: 'Looking into it.',
    unhinged: 'Hold on, checking.',
    encouraging: 'Checking on that now.'
  };
  function toolAckLine(toolName, personaId) {
    const p = String(personaId || activePersonaId || 'professional').toLowerCase();
    const base = TOOL_ACKS[p] || TOOL_ACKS.professional;
    const t = String(toolName || '').toLowerCase();
    if (!t) return base;
    if (/^(?:web|search|browse)/.test(t)) return p === 'crisp' ? 'Searching.' : 'Looking that up.';
    if (/^(?:shell|terminal|verify)/.test(t)) return p === 'crisp' ? 'Running it.' : 'Running that now.';
    return base;
  }
  const ackedToolRuns = new Set();
  function ackTool(toolName, agentId) {
    if (!speaker.isOn() || listening || talking()) return false;
    const target = String(agentId || currentAgentId());
    const openMain = registry.live().find(r => r.state === 'open' && !r.aside && !r.audible
      && (!target || !r.agentId || r.agentId === target));
    if (!openMain) return false;
    const line = toolAckLine(toolName, activePersonaId);
    if (!line) return false;
    const aside = open({ owner: openMain.owner, agentId: openMain.agentId || target, volume: 0.85 });
    aside.aside = true;
    speakChunk(aside.handle, line, activeVoiceId);
    endReply(aside.handle);
    return true;
  }
  function wireToolAcks() {
    if (wireToolAcks._wired || typeof U === 'undefined' || !U || !U.bus || typeof U.bus.on !== 'function') return;
    wireToolAcks._wired = true;
    U.bus.on('agent.tool_call', ev => {
      if (!ev || !ev.runId || ackedToolRuns.has(ev.runId)) return;
      if (!speaker.isOn() || listening || talking()) return;
      if (ackTool(ev.name, ev.agentId)) {
        ackedToolRuns.add(ev.runId);
        if (ackedToolRuns.size > 32) ackedToolRuns.delete(ackedToolRuns.values().next().value);
      }
    });
    U.bus.on('agent.run.end', ev => { if (ev && ev.runId) ackedToolRuns.delete(ev.runId); });
  }

  // an ambient, muttered aside — station-life flavor (from world.js curiosity remarks), in the agent's
  // own voice but quieter + slower so it reads as talking to itself. It stays silent during any live
  // exchange (incl. an open hands-free loop) so it can't collide with conversation or feed the open mic;
  // re-arming on end covers "voice mode toggled on mid-mutter" so the loop never hangs.
  function mutter(text) {
    if (!speaker.isOn()) return;
    if (convoMode || speaking || draining() || currentAudio || listening || rearmTimer || busyNow()) return;
    const t = String(text || '').trim();
    if (!t) return;
    const aside = open({ volume: 0.5, speedMul: 0.88 }); aside.aside = true;
    speakChunk(aside.handle, t, activeVoiceId);
    endReply(aside.handle, maybeRearm);
  }

  // pick an in-character ambient line for the active persona (so the gremlin and the old-salt don't both
  // mutter a flat "noted."). Falls back to the generic pool. world.js uses the SAME returned line for the
  // bubble AND the spoken aside, so caption and voice always match.
  function ambientLine(fallback) {
    try {
      const p = (typeof Personas !== 'undefined' && Personas.get) ? Personas.get(activePersonaId) : null;
      if (p && Personas.ambient) {
        const a = typeof App !== 'undefined' && App.currentAgent ? App.currentAgent() : null;
        const matches = a && Personas.resolve(a.personaId) === Personas.resolve(activePersonaId);
        const lines = Personas.ambient(activePersonaId, matches ? a.voiceTraits : null, matches ? a.customVoice : '');
        return lines.length ? lines[(Math.random() * lines.length) | 0] : '';
      }
      if (p && p.ambientLines && p.ambientLines.length && Math.random() < 0.65) return p.ambientLines[(Math.random() * p.ambientLines.length) | 0];
    } catch (_) {}
    return (fallback && fallback.length) ? fallback[(Math.random() * fallback.length) | 0] : '';
  }

  /* ======================================================================
     HANDS-FREE VOICE MODE — the self-driving listen → send → speak → listen loop
     ====================================================================== */

  // the agent finished speaking a reply → try to re-open the mic (no-op unless in voice mode).
  function onReplyEnded() { maybeRearm(); }
  // a run fully finished (called from chat.js's finally — covers task turns that never spoke).
  function onTurnEnd() { maybeRearm(); }

  // re-open the mic once the turn is genuinely done: not in a run, not still speaking, not already
  // listening. Whichever finishing event (TTS end / run end) lands last is the one that arms it.
  // NB: a reply enqueues its chunks (draining()) before the first <audio> starts, so chat.js's
  // run-end hook can land while `speaking` is still false but audio is imminent. We must treat that
  // enqueued/in-flight state as "not done" — otherwise the mic would re-open into the agent's own
  // voice (echo) or clip the not-yet-started reply (swallow). onReplyEnded then arms it.
  // "is the agent making (or about to make) sound?" — draining() covers every audible reply incl.
  // every inter-chunk fetch gap, `playing`/`currentAudio` cover the live neural <audio>. The loop waits
  // through all of it, or the re-opened mic would capture the agent's own voice (echo).
  function talking() { return draining() || playing || !!currentAudio; }
  function maybeRearm() {
    if (!convoMode || !canListen() || rearmTimer) return;
    if ((busyNow() && !coordinator) || coordinatorPaused || listening || talking()) return;
    const delay = REARM_DELAY;   // neural <audio> stops cleanly → a short echo guard is enough
    rearmTimer = setTimeout(() => {
      rearmTimer = null;
      if (convoMode && (!busyNow() || coordinator) && !coordinatorPaused && !listening && !talking()) startListening();
    }, delay);
  }

  // turn hands-free on/off. ON jumps straight into listening; agents must be audible to converse,
  // so it also borrows the speaker for the loop. OFF tears the loop down.
  function toggleVoiceMode() {
    if (!canListen()) return;
    clearResumeCue();
    convoMode = !convoMode;
    coordinatorEvent('onState', 'listening');
    if (typeof SFX !== 'undefined') SFX.open();
    if (convoMode) {
      savePref(LS_CONVO, true);   // remember the hands-free intent so a refresh can offer one-tap resume
      setSpeaker({ lease: 'handsfree' });   // you have to hear it: held on until the loop ends (endSession), never saved
      emptyStreak = 0; micErrStreak = 0;
      reflectMode();
      if ((!busyNow() || coordinator) && !listening && !speaking) startListening();
      else setStatus('voice mode on');
    } else {
      savePref(LS_CONVO, false);   // deliberate exit — don't nag to resume next session
      stopConvo();
    }
  }

  /* ONE teardown for hands-free exit, refused classic mic, DISCONNECT, /voice off, init and Live start/failure/end.
     Revoke pending starts and abort the take without sending buffered words as a new run. Speech ends with this
     cause ('all' by default; 'audible' preserves a thinking reply). Release handsfree plus the named lease, returning
     to the Commander's speaker choice; releasing live also detaches that call's hooks and restores classic STT. */
  function endSession(cause, opts) {
    opts = opts || {};
    const was = convoMode;
    convoMode = false;
    pendingListen = null;   // capability waits and delayed barge-in clicks belong to this session too
    clearTimeout(rearmTimer); rearmTimer = null;
    if (listening) { discardDictation(); sttProvider.abort(); }
    stopSpeaking(opts.scope || 'all', cause);
    setSpeaker({ release: 'handsfree' });
    if (opts.lease) setSpeaker({ release: opts.lease });
    reflectMode();
    if (was && !busyNow()) setStatus('online');
    if (was) coordinatorEvent('onState', 'ended');
    if (opts.lease === 'live') { detachCoordinator(); sttProvider = classicSttProvider; setLocalTts(false); }
  }
  function stopConvo() { endSession('handsfree_off'); }   // hands-free off

  // a silent listen in voice mode: try again a few times, then go passive so the mic isn't hot forever.
  function handleEmptyListen() {
    emptyStreak++;
    if (coordinator && !pendingDiag) { maybeRearm(); return; }
    // Hands-free gave up after three "empty" listens without ever naming why. If those listens failed for a
    // REASON (a 403 after a respawn, a provider 500), say that instead of implying nobody spoke.
    if (emptyStreak >= MAX_EMPTY) { emptyStreak = 0; setStatus(takeDiag() || 'voice mode — tap the mic when ready'); return; }
    maybeRearm();
  }

  /* ======================================================================
     INPUT — speak to your agent (STT)
     ====================================================================== */

  let rec = null;
  /* the STT provider seam. start(cbs) opens a listen; callbacks: onInterim(partial), onFinal(text),
     onEnd(), onError(msg). Two implementations share this contract so the whole listen loop (push-to-talk
     + hands-free) is provider-agnostic:
       • recorderProvider  — MediaRecorder → POST /api/stt (server Whisper). The PREFERRED path everywhere
                             the mic can be recorded: verbatim transcripts (browser SR censors profanity),
                             and the only path on desktop (WebView2 has no SpeechRecognition). No interim
                             text (that's fine — the UI shows a live 'listening…' state instead).
       • webSpeechProvider — browser-native SpeechRecognition (real interim results, but Google-censored).
                             The FALLBACK: no MediaRecorder, `?stt=web`, or a keyless sidecar (the 'no key'
                             latch).
     The sidecar capability probe selects the classic provider; Local Live may temporarily install its own
     coordinator provider, then restores the classic choice on teardown. */
  const webSpeechProvider = (() => {
    let take = null;
    function finish(t, deliver) {
      if (take !== t) return;
      take = null;
      if (deliver && t.cbs.onFinal) t.cbs.onFinal(t.finalText.trim());
      if (t.cbs.onEnd) t.cbs.onEnd();
    }
    function launch(t) {
      if (take !== t) return;
      const r = new SR();
      rec = r;
      // STALE-INSTANCE GUARD: a recognition that errored may fire its `onend` LATE after a fresh listen
      // started. Ownership belongs to both this take and this concrete browser-recognition instance.
      const superseded = () => take !== t || rec !== r;
      let ended = false;
      const settle = () => { if (rec === r) rec = null; };
      r.lang = 'en-US';
      r.interimResults = true;
      r.continuous = t.manual;   // Local Live keeps automatic one-utterance endpointing.
      r.maxAlternatives = 1;
      r.onresult = e => {
        if (superseded()) return;
        let interim = '';
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const rr = e.results[i];
          if (rr.isFinal) t.finalText = (t.finalText + ' ' + rr[0].transcript).trim();
          else interim += rr[0].transcript;
        }
        t.cbs.onInterim && t.cbs.onInterim((t.finalText + ' ' + interim).trim());
      };
      r.onerror = e => {
        if (superseded()) return;
        const code = (e && e.error) || 'error';
        // A browser may report ordinary quiet as `no-speech` before ending its recognition instance. Quiet
        // is not a stop click: let onend reopen the same standard take with its accumulated transcript.
        if (t.manual && code === 'no-speech' && !t.stopRequested) return;
        t.cbs.onError && t.cbs.onError(code);
      };
      r.onend = () => {
        if (ended) return; ended = true;
        if (superseded()) return;
        settle();
        // Browser speech services can end a continuous session after a pause. For a standard two-click take,
        // reopen silently and retain the accumulated words; only an explicit stop owns finalization.
        if (t.manual && !t.stopRequested && !t.abortRequested && listening) {
          setTimeout(() => launch(t), 100);
          return;
        }
        finish(t, !t.abortRequested);
      };
      try { r.start(); }
      catch (_) { settle(); if (take === t) take = null; t.cbs.onError && t.cbs.onError('start-failed'); }
    }
    return {
      name: 'web-speech',
      start(cbs) {
        if (!SR) { cbs.onError && cbs.onError('unsupported'); return; }
        const t = { cbs, finalText: '', manual: !coordinator && !convoMode, stopRequested: false, abortRequested: false };
        take = t; launch(t);
      },
      stop() {
        const t = take; if (!t) return;
        t.stopRequested = true;
        if (rec) { try { rec.stop(); } catch (_) { finish(t, true); } }
        else finish(t, true);
      },
      abort() {
        const t = take; if (!t) return;
        t.abortRequested = true;
        if (rec) { try { rec.abort(); } catch (_) { finish(t, false); } }
        else finish(t, false);
      }
    };
  })();

  /* recorderProvider — record the mic, POST the clip to /api/stt, deliver the transcription as onFinal.
     No browser-native STT is used, so this is what makes voice mode work on desktop (and under ?stt=recorder).
     Standard voice is explicitly click-to-talk: silence never finalizes a take; the second click does. A
     two-minute safety ceiling releases a forgotten microphone. stop() ends+delivers; abort() discards. */
  const REC = {
    // Silence is never a submit signal in standard voice. This ceiling only releases a forgotten mic.
    HARD_CAP_MS: 120000
  };
  // ceiling on how long we wait for the mic-permission prompt / getUserMedia to settle. A DISMISSED prompt
  // (user clicks away without choosing) leaves the promise pending forever on WebView2 + some browsers; this
  // turns that into a recoverable 'mic-failed' instead of a mic button wedged in the 'rec' state until reload.
  const GUM_TIMEOUT_MS = 12000;
  const recorderProvider = (() => {
    let stream = null, mr = null, chunks = [], ac = null;
    let pcmProcessor = null, pcmSink = null, pcmFrames = [], pcmSamples = 0, pcmRate = 0, takeSttMode = 'cloud';
    let continuous = null, finalRecognizer = null;
    let previewPending = false, previewAbort = null, previewSeq = 0, previewLastAt = 0;
    let previewDoneAt = 0, previewCostMs = 0;
    let cb = null, mime = '';
    let aborted = false, delivered = false, hardCapTimer = null;
    const LOCAL_PREVIEW_MIN_MS = 400;
    const LOCAL_PREVIEW_INTERVAL_MS = 650;
    /* A preview re-transcribes the WHOLE take so far (Windows: a fresh PowerShell + System.Speech per call), so each one
       costs more than the last. Started again the moment the previous one ended, they ran back to back for the whole
       take - O(T^2) work and a core kept busy. The next preview now waits at least as long as the last one took: the
       work stays at most half the wall time, however long the take runs. */
    const LOCAL_PREVIEW_IDLE_FACTOR = 1;

    function pickMime() {
      const prefs = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
      for (const m of prefs) { try { if (MediaRecorder.isTypeSupported(m)) return m; } catch (_) {} }
      return '';   // let the browser choose
    }
    function fmtFromMime(m) {
      if (/webm/.test(m)) return 'webm';
      if (/ogg/.test(m)) return 'ogg';
      if (/mp4|m4a|aac/.test(m)) return 'mp4';
      if (/wav/.test(m)) return 'wav';
      return 'webm';
    }
    function teardownAudio() {
      if (hardCapTimer) { clearTimeout(hardCapTimer); hardCapTimer = null; }
      try { if (pcmProcessor && pcmProcessor.port) pcmProcessor.port.onmessage = null; } catch (_) {}
      try { if (pcmProcessor) pcmProcessor.disconnect(); } catch (_) {}
      try { if (pcmSink) pcmSink.disconnect(); } catch (_) {}
      pcmProcessor = pcmSink = null;
      if (previewAbort) { try { previewAbort.abort(); } catch (_) {} previewAbort = null; }
      previewPending = false;
      if (ac) { try { ac.close(); } catch (_) {} ac = null; }
      if (stream) { try { stream.getTracks().forEach(t => t.stop()); } catch (_) {} stream = null; }
    }
    function mono16k(frames, fromRate) {
      let total = 0;
      for (const frame of frames) total += frame.length;
      if (!total) return new Float32Array(0);
      const input = new Float32Array(total);
      let offset = 0;
      for (const frame of frames) { input.set(frame, offset); offset += frame.length; }
      if (fromRate === 16000) return input;
      const ratio = fromRate / 16000;
      const output = new Float32Array(Math.floor(input.length / ratio));
      for (let i = 0; i < output.length; i++) {
        const start = Math.floor(i * ratio), end = Math.min(input.length, Math.floor((i + 1) * ratio));
        let sum = 0;
        for (let j = start; j < end; j++) sum += input[j];
        output[i] = sum / Math.max(1, end - start);
      }
      return output;
    }
    async function transcribeLocalFrames(frames, signal, mode = 'local', rate = pcmRate || 48000) {
      const pcm = mono16k(frames, rate);
      if (!pcm.length) return { text: '', reason: 'local microphone capture produced no audio', failed: true };
      const r = await fetch(mode === 'native' ? '/api/stt/native' : '/api/local-voice/transcribe', {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: pcm.buffer, signal
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) { console.warn('[voice] STT HTTP', r.status); return { text: '', reason: (j && (j.error || j.reason)) || 'the station could not write down what you said', failed: true }; }
      return { text: String((j && j.text) || ''), reason: j && (j.error || j.reason) };
    }
    async function transcribeLocalPcm() {
      const recognizer = continuous; continuous = null; finalRecognizer = recognizer;
      const frames = pcmFrames.slice(), rate = pcmRate || 48000, seq = previewSeq;
      pcmFrames = []; pcmSamples = 0;
      try {
        if (recognizer) {
          try { if (!recognizer.failed) return await recognizer.finish(); }
          catch (_) { /* Retain the original capture for the recorded fallback. */ }
          recognizer.cancel();
        }
        if (aborted || seq !== previewSeq) return {text:''};
        return await transcribeLocalFrames(frames, undefined, 'local', rate);
      } finally { if (finalRecognizer === recognizer) finalRecognizer = null; }
    }
    async function transcribeNativePcm() {
      const pcm = mono16k(pcmFrames.slice(), pcmRate || 48000);
      pcmFrames = []; pcmSamples = 0;
      if (!pcm.length) return { text: '', reason: 'native microphone capture produced no audio', failed: true };
      const r = await fetch('/api/stt/native', {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: pcm.buffer
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) console.warn('[voice] STT HTTP', r.status);
      if (!r.ok || !j.ok) return { text: '', reason: (j && (j.error || j.reason)) || 'the station could not write down what you said', failed: true };
      return { text: String((j && j.text) || ''), reason: j && (j.error || j.reason) };
    }
    function requestLocalPreview() {
      if (continuous && !continuous.failed) return;
      const previewMode = takeSttMode === 'local' || takeSttMode === 'native' ? takeSttMode : classicPreviewMode;
      if (!previewMode || previewPending || delivered || aborted || !cb || !cb.onInterim) return;
      const capturedMs = pcmSamples / Math.max(1, pcmRate || 48000) * 1000;
      const now = Date.now();
      if (capturedMs < LOCAL_PREVIEW_MIN_MS || (previewLastAt && now - previewLastAt < LOCAL_PREVIEW_INTERVAL_MS)) return;
      if (previewDoneAt && now - previewDoneAt < previewCostMs * LOCAL_PREVIEW_IDLE_FACTOR) return;
      previewLastAt = now;
      previewPending = true;
      const seq = previewSeq;
      const ac = new AbortController();
      previewAbort = ac;
      transcribeLocalFrames(pcmFrames.slice(), ac.signal, previewMode).then(({ text }) => {
        if (!text || ac.signal.aborted || seq !== previewSeq || delivered || aborted) return;
        cb && cb.onInterim && cb.onInterim(String(text).trim());
      }).catch(error => {
        if (!error || error.name !== 'AbortError') console.warn('[voice] local preview failed:', (error && error.message) || error);
      }).finally(() => {
        if (previewAbort === ac) {
          previewAbort = null; previewPending = false;
          previewDoneAt = Date.now(); previewCostMs = Math.max(0, previewDoneAt - now);
        }
      });
    }
    async function transcribe(blob) {
      // The bundled macOS/local engine consumes mono Float32 PCM. MediaRecorder emits WebM/MP4, so sending
      // its container bytes guarantees an honest but useless "local engine needs wav" response. Capture PCM
      // from the same stream and use the local endpoint only when the sidecar proved that is the selected leg.
      if (takeSttMode === 'local') return transcribeLocalPcm();
      if (continuous) { continuous.cancel(); continuous = null; }
      if (takeSttMode === 'native') return transcribeNativePcm();
      const fmt = fmtFromMime(mime || blob.type || '');
      // desktop: the page holds no key (it is in the sidecar's keychain). In a browser the page sends ONLY its
      // OpenRouter key, named as one: the sidecar sends a page key to openrouter.ai only when the pair says openrouter.
      // (It used to send the RUN provider's key here, so an OpenAI or Anthropic secret went to openrouter.ai.)
      const cred = sttCred();
      const hint = sttContextHint();
      const headers = { 'Content-Type': blob.type || ('audio/' + fmt) };
      let body = blob;
      if (typeof Harness !== 'undefined' && Harness.isDesktop?.()) {
        // The desktop origin cannot send custom STT headers. Use the existing JSON transport.
        const seq = previewSeq;
        const audio = await new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(',')[1]);
          reader.onerror = () => reject(reader.error);
          reader.readAsDataURL(blob);
        });
        if (aborted || seq !== previewSeq) return { text: '' };
        headers['Content-Type'] = 'application/json';
        body = JSON.stringify({ audio, format: fmt, hint, key: cred.key, keyProvider: cred.provider });
      } else {
        if (cred.key) { headers['X-OpenRouter-Key'] = cred.key; headers['X-Speech-Key-Provider'] = cred.provider; }
        if (hint) headers['X-STT-Hint'] = hint;
      }
      const r = await fetch('/api/stt', { method: 'POST', headers, body });
      const j = await r.json().catch(() => ({}));
      /* CHECK r.ok. `fetch` RESOLVES on 4xx/5xx, and the route's honest 200-degrade envelope is not the only
         thing that can come back: rejectBadApiToken answers 403 with the plain text 'forbidden token' BEFORE
         the route table is reached — the documented state after a sidecar respawn, where the page still holds
         the old X-StarNet-Token — and any 5xx/HTML/empty error body behaves the same. r.json() then rejects,
         the catch yields {}, and an UNREACHABLE endpoint was laundered into a CONFIRMED-EMPTY transcript:
         the user's spoken sentence disappeared with no error and no diagnostic, byte-identical to having said
         nothing into a dead room. An unknown is not an empty. */
      if (!r.ok && !(j && (j.text || j.reason))) {
        // Read through the ONE shared classifier (Harness.classifyApiFailure): a 403 is a restart only when the page's
        // stale-token recovery proved it, and a page the station KEPT its key from (tokenWithheld) is not a restart — a
        // reload only re-runs the same ownership check, and the station notice says why (review threads-backend-05).
        const f = apiFailureOf(r);
        const reason = f && (f.code === 'token_withheld' || f.code === 'stale_session' || f.code === 'forbidden') ? f.message
          : 'the station could not write down what you said';
        console.warn('[voice] STT HTTP', r.status);
        return { text: '', reason, failed: true };
      }
      if (j && j.reason) console.warn('[voice] STT:', j.reason);
      return { text: (j && j.text) || '', reason: j && j.reason };
    }
    function finish() {
      if (delivered) return; delivered = true;
      // Local STT consumes the parallel PCM capture, so a WebView that withholds its final MediaRecorder
      // chunk must not discard audio we demonstrably captured through WebAudio.
      const blob = chunks.length ? new Blob(chunks, { type: mime || 'audio/webm' })
        : ((takeSttMode === 'local' || takeSttMode === 'native') && pcmFrames.length
            ? new Blob([new Uint8Array(1)], { type: 'audio/wav' }) : null);
      chunks = [];
      if (aborted || !blob || !blob.size) { cb && cb.onEnd && cb.onEnd(); return; }
      const seq = previewSeq;
      transcribe(blob).then(({ text, reason }) => {
        if (seq !== previewSeq) return;
        if (aborted) { cb && cb.onEnd && cb.onEnd(); return; }
        // setDiagStatus, not setStatus: cb.onEnd() below runs endListening() in this same synchronous block
        // and its restore would otherwise repaint 'online' over this before a single frame is drawn.
        if (!text && reason) {
          // Name the real reason (truthful telemetry), but say the bare structural 'no key' in plain words.
          const r = String(reason);
          setDiagStatus(/^no key$/i.test(r.trim()) ? 'Voice input needs a speech provider — connect OpenAI or Groq, or use Live Voice'
            : 'Voice input: ' + r.slice(0, 80));
          maybeFallbackToWebSpeech(reason);
        }
        cb && cb.onFinal && cb.onFinal(String(text || '').trim());
        cb && cb.onEnd && cb.onEnd();
      }).catch(e => {
        if (seq !== previewSeq || aborted) return;
        console.warn('[voice] STT post failed:', (e && e.message) || e);
        cb && cb.onError && cb.onError('stt-failed');
        cb && cb.onEnd && cb.onEnd();
      });
    }
    async function start(cbs) {
      if (continuous) continuous.cancel(); continuous = null;
      if (finalRecognizer) finalRecognizer.cancel(); finalRecognizer = null;
      cb = cbs; chunks = []; pcmFrames = []; pcmSamples = 0; pcmRate = 0; takeSttMode = classicSttMode;
      previewSeq++; previewPending = false; previewAbort = null; previewLastAt = 0; previewDoneAt = 0; previewCostMs = 0;
      aborted = false; delivered = false;
      // This take's identity. A click-stop-click during the permission prompt resets the shared flags above, so
      // the FIRST take's late getUserMedia used to pass the re-entry guard and build a second hot recorder (mic
      // left on, frames mixed, its prompt timeout firing 'mic-failed' into the new take).
      const take = previewSeq;
      if (takeSttMode === 'local' || classicPreviewMode === 'local') fetch('/api/local-voice/warm?tts=0', {method:'POST'}).catch(() => {});
      let granted = null, asked = null;
      try {
        // DEAD-BUTTON GUARD: getUserMedia can hang forever if the mic-permission prompt is DISMISSED (not
        // answered) — WebView2 and some browsers never settle the promise. Without a ceiling, `listening`
        // stays true and the mic button is wedged 'rec' until a page reload. Race the request against a
        // timeout so a stuck prompt degrades to a recoverable error instead of a permanently dead button.
        asked = navigator.mediaDevices.getUserMedia({ audio: true });
        granted = await Promise.race([
          asked,
          new Promise((_, rej) => setTimeout(() => { const e = new Error('mic prompt timed out'); e.name = 'TimeoutError'; rej(e); }, GUM_TIMEOUT_MS))
        ]);
      } catch (e) {
        // A prompt answered AFTER the timeout still opens the microphone, and nothing would ever stop that stream:
        // the mic stayed live (the OS recording light on) until a reload. Release a late grant the moment it lands.
        if (asked) asked.then(late => { try { late.getTracks().forEach(t => t.stop()); } catch (_) {} }, () => {});
        if (take !== previewSeq || aborted || delivered) return;   // a stopped or newer take owns the callbacks now
        // NotAllowedError / SecurityError → the user (or policy) denied the mic. Map to the SR error string
        // so startListening()'s existing not-allowed branch (drop hands-free + clear copy) fires unchanged.
        const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
        cb && cb.onError && cb.onError(denied ? 'not-allowed' : 'mic-failed');
        return;
      }
      // RE-ENTRY GUARD: stop()/abort() may have run WHILE getUserMedia was in flight (user clicked the mic
      // again, or a teardown/barge-in landed). If so, don't spin up a hot recorder no one is listening to —
      // release the just-granted stream and bail. `aborted` is set by abort(); `delivered` by a stop() that
      // ran before the stream arrived (mr was still null → it went straight to finish()).
      if (take !== previewSeq || aborted || delivered) { try { granted.getTracks().forEach(t => t.stop()); } catch (_) {} return; }
      stream = granted;
      try {
        mime = pickMime();
        const recorder = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        mr = recorder;
        const owns = () => take === previewSeq && mr === recorder;
        mime = recorder.mimeType || mime;
        recorder.ondataavailable = e => { if (owns() && e.data && e.data.size) chunks.push(e.data); };
        recorder.onstop = () => { if (owns()) { teardownAudio(); finish(); } };
        recorder.onerror = () => { if (owns()) { teardownAudio(); if (!delivered) { cb && cb.onError && cb.onError('rec-error'); } } };
        // WebAudio PCM capture for local/native transcription & live previews (AudioWorklet preferred,
        // ScriptProcessorNode fallback for embedded WebViews or test harnesses without AudioWorklet).
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          ac = new AC(); const src = ac.createMediaStreamSource(stream);
          const onPcm = samples => {
            if (!owns() || !samples || !samples.length) return;
            const copy = samples instanceof Float32Array ? new Float32Array(samples) : Float32Array.from(samples);
            pcmFrames.push(copy);
            pcmSamples += copy.length;
            if (continuous) continuous.push(copy);
            requestLocalPreview();
          };
          const wireStreamPreview = () => {
            pcmRate = ac.sampleRate || 48000;
            if (typeof VoiceStream !== 'undefined' && (takeSttMode === 'local' || classicPreviewMode === 'local')) {
              const seq = previewSeq;
              continuous = VoiceStream.open({rate: pcmRate, onUpdate: update => {
                if (seq === previewSeq && !delivered && !aborted && update.text) cb && cb.onInterim && cb.onInterim(update.text);
              }});
            }
          };
          const wireScriptProcessor = () => {
            if (!ac || !ac.createScriptProcessor || !owns()) return;
            pcmProcessor = ac.createScriptProcessor(2048, 1, 1);
            pcmSink = ac.createGain(); pcmSink.gain.value = 0;
            pcmProcessor.onaudioprocess = e => {
              if (!owns()) return;
              const samples = e && e.inputBuffer && e.inputBuffer.getChannelData(0);
              if (samples && samples.length) onPcm(samples);
            };
            src.connect(pcmProcessor); pcmProcessor.connect(pcmSink); pcmSink.connect(ac.destination);
            wireStreamPreview();
          };
          if (ac.audioWorklet && typeof AudioWorkletNode === 'function') {
            ac.audioWorklet.addModule('app/voice-worklet.js').then(() => {
              if (!owns() || !ac) return;
              const worklet = new AudioWorkletNode(ac, 'starnet-pcm-capture');
              pcmSink = ac.createGain(); pcmSink.gain.value = 0;
              worklet.port.onmessage = ev => { if (owns() && ev && ArrayBuffer.isView(ev.data)) onPcm(ev.data); };
              pcmProcessor = worklet;
              src.connect(pcmProcessor); pcmProcessor.connect(pcmSink); pcmSink.connect(ac.destination);
              wireStreamPreview();
            }).catch(() => { if (owns()) wireScriptProcessor(); });
          } else {
            wireScriptProcessor();
          }
        } catch (_) { ac = null; }
        recorder.start();
        hardCapTimer = setTimeout(() => { if (owns()) stop(); }, REC.HARD_CAP_MS);   // this take's absolute ceiling
      } catch (e) {
        teardownAudio();
        cb && cb.onError && cb.onError('rec-failed');
      }
    }
    function stop() {   // end + deliver
      if (mr && mr.state !== 'inactive') { try { mr.stop(); } catch (_) { teardownAudio(); finish(); } }
      else { teardownAudio(); finish(); }
    }
    function abort() {   // hard stop, discard (teardown / barge-in)
      aborted = true;
      if (finalRecognizer) finalRecognizer.cancel(); finalRecognizer = null;
      if (continuous) continuous.cancel(); continuous = null;
      if (mr && mr.state !== 'inactive') { try { mr.stop(); } catch (_) {} }
      teardownAudio();
      // deliver an onEnd so endListening() runs its teardown branch; onFinal is suppressed by `aborted`.
      delivered = true; cb && cb.onEnd && cb.onEnd();
    }
    return { name: 'recorder', start, stop, abort };
  })();

  // OAuth Live fallback for embedded Windows WebView2, which has MediaRecorder but no SpeechRecognition.
  // The local sidecar invokes the OS dictation engine against the default mic; no cloud speech key is used.
  const nativeSpeechProvider = (() => {
    let take = null;
    async function start(h) {
      const current = { hooks: h, ac: new AbortController() };
      take = current;
      try {
        const r = await fetch('/api/stt/native', { method: 'POST', signal: current.ac.signal });
        const j = await r.json().catch(() => ({}));
        if (take !== current) return;
        const hooks = current.hooks;
        if (!r.ok || j.error && !j.text) {
          if (j.error === 'no-speech') hooks && hooks.onError && hooks.onError('no-speech');
          else hooks && hooks.onError && hooks.onError('native-unavailable');
        } else if (j.text) hooks && hooks.onFinal && hooks.onFinal(j.text);
      } catch (e) {
        if (take === current && !(e && e.name === 'AbortError')) h && h.onError && h.onError('native-unavailable');
      } finally {
        if (take === current) {
          take = null;
          if (h && h.onEnd) h.onEnd();
        }
      }
    }
    function stop() {
      const current = take; take = null;
      if (!current) return;
      current.ac.abort();
      if (current.hooks && current.hooks.onEnd) current.hooks.onEnd();
    }
    function abort() { stop(); }
    return { name: 'native', start, stop, abort };
  })();

  /* Classic provider selection starts with browser feature detection, then the sidecar's truthful capability
     snapshot chooses cloud recorder, local PCM, or native Windows dictation. Browser SpeechRecognition is the
     fallback for a keyless browser. `?stt=recorder` and `?stt=web` remain explicit diagnostic overrides. */
  let classicSttProvider =
    forceRecorder  ? (canRecordMic ? recorderProvider : webSpeechProvider) :
    forceWebSpeech ? webSpeechProvider :
    (canRecordMic ? recorderProvider : webSpeechProvider);
  let sttProvider = classicSttProvider;
  let classicSttMode = 'cloud';
  let classicPreviewMode = '';
  let coordinatorPaused = false;
  let classicProviderReady = !!(forceRecorder || forceWebSpeech);
  let classicProviderProbe = null;
  let pendingListen = null;
  function applyClassicSttStatus(status) {
    const preferred = String((status && status.preferred) || '');
    classicPreviewMode = status && status.local ? 'local' : status && status.native ? 'native' : '';
    if (!forceRecorder && !forceWebSpeech) {
      if (preferred === 'native' && canRecordMic) { classicSttProvider = recorderProvider; classicSttMode = 'native'; }
      else if (preferred === 'native') { classicSttProvider = nativeSpeechProvider; classicSttMode = 'native'; }
      else if (preferred === 'local' && canRecordMic) { classicSttProvider = recorderProvider; classicSttMode = 'local'; }
      else if (preferred === 'cloud' && canRecordMic) { classicSttProvider = recorderProvider; classicSttMode = 'cloud'; }
      else if (preferred === 'none' && SR) { classicSttProvider = webSpeechProvider; classicSttMode = 'web'; }
    }
    classicProviderReady = true;
    if (!coordinator && !listening) sttProvider = classicSttProvider;
  }
  function probeClassicStt() {
    if (forceRecorder || forceWebSpeech || typeof fetch === 'undefined') { classicProviderReady = true; return Promise.resolve(); }
    classicProviderReady = false;
    const probe = fetch('/api/stt/status', { method: 'GET' })
      .then(r => r.ok ? r.json() : null)
      .then(status => { if (classicProviderProbe === probe) applyClassicSttStatus(status); })
      .catch(() => { if (classicProviderProbe === probe) classicProviderReady = true; });
    classicProviderProbe = probe;
    return classicProviderProbe;
  }
  /* the 'no key' latch: /api/stt fail-opens with {text:'', reason:'no key'} when the sidecar has NO
     transcription credential (no Groq/OpenAI/OpenRouter key). A keyless browser session would otherwise
     get silent empty listens forever — fall back to browser-native SR (censored, but working) for the
     rest of the session. Any OTHER degrade reason (network, provider 4xx) does NOT latch: the credential
     exists, so the verbatim path stays preferred and the next listen re-tries it. */
  function maybeFallbackToWebSpeech(reason) {
    if (String(reason || '') !== 'no key') return;
    if (forceRecorder || !SR || sttProvider !== recorderProvider) return;
    classicSttProvider = webSpeechProvider; classicSttMode = 'web';
    if (!coordinator) sttProvider = classicSttProvider;
    console.warn('[voice] server STT has no credential — falling back to browser speech recognition (it censors profanity; add a Groq/OpenAI/OpenRouter key for verbatim transcripts)');
  }

  /* Lightweight, secret-free station vocabulary hint for Whisper /api/stt (`X-STT-Hint`).
     Only short, header-safe crew names. Freeform chat titles stay on the station. */
  function sttContextHint() {
    const terms = ['StarNet'];
    const add = v => {
      const s = String(v || '').replace(/[\r\n\t]+/g, ' ').trim();
      if (/^[A-Za-z0-9 ._'-]{1,40}$/.test(s) && !/^(?:agent|general|new chat|new session)$/i.test(s) && terms.indexOf(s) < 0) terms.push(s);
    };
    add(activeVoiceId);
    try {
      const sel = el('comms-agent-select');
      if (sel && sel.options) for (const opt of Array.from(sel.options).slice(0, 8)) add(opt.textContent);
    } catch (_) {}
    return terms.join(', ').slice(0, 180);
  }

  function busyNow() { return typeof Chat !== 'undefined' && Chat.isBusy && Chat.isBusy(); }

  /* A Live call's mic loop stops on an error ONE way (a refused microphone, or MAX_MIC_ERRORS failures in a row): it
     PAUSES. Never stopConvo(), which cancels every reply, the answer the Commander is waiting for included. The reason
     is the tick's last status write (setDiagStatus) and reaches the Live panel's PAUSED state, error row and RESUME
     (onFatal). A resume, a new call or the call's end lifts the pause and the reason it parked (unpauseMicLoop). */
  function pauseMicLoop(code, why) {
    listening = false; setMicState(false);
    clearTimeout(rearmTimer); rearmTimer = null;
    coordinatorPaused = true; setDiagStatus(why);
    coordinatorEvent('onFatal', { code: String(code || ''), message: why });
  }
  function unpauseMicLoop() { coordinatorPaused = false; pendingDiag = ''; }

  function startListening() {
    if (coordinatorPaused) return;
    // init probes the sidecar in the background. If the first click wins that race, preserve the click and
    // begin as soon as the truthful provider snapshot arrives instead of guessing from WebView browser APIs.
    if (!coordinator && !classicProviderReady && classicProviderProbe) {
      if (!pendingListen) {
        const intent = { probe: true };
        pendingListen = intent;
        classicProviderProbe.finally(() => {
          if (pendingListen !== intent) return;
          pendingListen = null; startListening();
        });
      }
      return;
    }
    if (!canListen() || listening) return;
    if (!coordinator) sttProvider = classicSttProvider;
    if (busyNow() && !coordinator) { setStatus('busy — wait for the reply'); return; }  // classic mode stays half-duplex
    // Don't let the agent's voice bleed into the mic — but only cut speech that EXISTS: the audible scope leaves a
    // reply still thinking alone. An unconditional stop on every Live re-arm (coordinator mode re-opens the mic
    // while the run thinks) dropped the coming reply whole: Live Voice never spoke (since 0.11.0).
    if (talking()) stopSpeaking('audible', 'listen_start');
    clearTimeout(rearmTimer); rearmTimer = null;   // after the cut: its heartbeat must not schedule a second listen
    pendingListen = null;   // this actual take supersedes any earlier delayed click
    listening = true; sentThisListen = false; discarding = false; takeErr = false; setMicState(true);
    dictShown = ''; spent = false;   // fresh listen: dictation has written nothing yet — a typed draft in the box stays untouchable
    dictHome = !coordinator && typeof Composer !== 'undefined' ? Composer.listen() : null;
    savedStatus = currentStatusText();
    setStatus(convoMode ? 'voice mode — listening…' : 'recording — click the mic when finished');
    if (typeof SFX !== 'undefined') SFX.open();
    sttProvider.start({
      onInterim: t => {
        if (discarding || spent || !listening) return;
        coordinatorEvent('onInterim', String(t || ''));
        // DRAFT PROTECTION: an interim may only replace what dictation itself wrote — never a typed draft.
        // A non-empty composer that isn't our own last interim means the Commander is typing; leave it alone
        // (the status line still shows 'listening…', so dictation isn't silently lost — it lands via onFinal).
        if (!inputEl || !dictHere() || (inputEl.value && inputEl.value !== dictShown)) return;
        inputEl.value = t; dictShown = t; if (dictHome) Composer.hearing(t);
        if (typeof Chat !== 'undefined' && Chat.autoGrowInput) Chat.autoGrowInput();
      },
      onFinal: text => { submitTranscript(text); },
      onError: msg => {
        coordinatorEvent('onError', String(msg || 'speech recognition failed'));
        // a DENIED mic is a hard stop, never a hiccup to re-arm into: a Live call pauses its loop, the classic loop
        // ends (a reply still thinking still speaks), and both say how to fix it
        if (msg === 'not-allowed' || msg === 'service-not-allowed') {
          if (coordinator) return pauseMicLoop(msg, microphoneHelp());
          listening = false; setMicState(false);
          endSession('mic_denied', { scope: 'audible' });
          setStatus(microphoneHelp());
          return;
        }
        const hard = msg !== 'no-speech' && msg !== 'aborted';
        if (hard) takeErr = true;
        // the third hard error in a row pauses a Live loop (dictation re-spawned a failing engine every ~150ms under
        // "listening"); classic hands-free keeps its own passive give-up (handleEmptyListen), which never looped
        if (hard && coordinator && convoMode && ++micErrStreak >= MAX_MIC_ERRORS) {
          micErrStreak = 0;
          return pauseMicLoop(msg, 'Voice input paused — ' + micErrorText(msg) + '. Resume the mic to try again.');
        }
        endListening();
        // a failed mic OPEN (timeout on a dismissed prompt, getUserMedia error, recorder start failure) is
        // recoverable — say so plainly and invite a retry, rather than a cryptic 'mic: mic-failed' dead end.
        if (msg === 'mic-failed' || msg === 'rec-failed' || msg === 'rec-error') setStatus('mic didn\'t open — click the mic to try again');
        else if (hard) setStatus('Voice input: ' + micErrorText(msg) + ' — click the mic to try again');
      },
      onEnd: () => { endListening(); }
    });
  }

  function stopListening() {   // onend → onFinal handles the rest
    if (!listening) return;
    // The take is finished but not yet transcribed — say so instead of leaving 'recording — click the mic when
    // finished' up for the whole round-trip (the button looked dead after the second click).
    if (!convoMode) { setStatus('transcribing…'); if (micBtn) micBtn.title = 'transcribing…'; }
    sttProvider.stop();
  }

  /* ENTER ON WORDS THAT ARE STILL BEING HEARD ends the take. The words leave the message box with that Enter (chat.js holds them with
     their files) and when(go) is told, once, what to send: the whole of what was said or, when no more words come (none were made
     out, an error, a take that was cut off, no answer in HEARD_MS), the words as they were shown. null = they were said to StarNet
     itself (the spoken exit). -> null when the box holds something else. */
  function finishTake() {
    if (!listening || !dictHome || !dictShown || !inputEl || inputEl.value !== dictShown) return null;
    const e = entered = { words: dictShown.trim(), over: false, go: null, timer: setTimeout(takeNow, HEARD_MS), when(go) { e.go = go; if (e.over) go(e.words); } };
    spent = true; dictShown = '';
    stopListening(); return e;
  }
  function heardOut(said) {
    const e = entered; if (!e) return;
    entered = null; clearTimeout(e.timer);
    sentThisListen = true; emptyStreak = 0; micErrStreak = 0;
    if (said) { e.words = said; e.whole = true; }   // whole: the last words are in (else they are the ones that were shown)
    if (spokenExit(e.words)) e.words = null;
    e.over = true; if (e.go) e.go(e.words);
  }
  // no more is waited for: its chat is being left (composer.js), or no answer came
  function takeNow() {
    if (!entered) return;
    heardOut('');
    if (listening) { discarding = true; sttProvider.abort(); }
  }

  function clearDictationPreview() {
    // DRAFT PROTECTION (text-deletion bug): a listen used to clear the composer UNCONDITIONALLY here — wiping
    // whatever the Commander had TYPED whenever the mic finalized (even an empty/noise transcript). Only text
    // dictation itself wrote (dictShown, the interim preview) is ours to clear; a typed draft is never touched.
    if (inputEl && dictHere() && inputEl.value && inputEl.value === dictShown) { inputEl.value = ''; if (typeof Chat !== 'undefined' && Chat.autoGrowInput) Chat.autoGrowInput(); }
    dictShown = '';
  }
  // An aborted take may never call onFinal. Retire its preview immediately,
  // including when a coordinator pause has already stopped the listening UI.
  function discardDictation() {
    heardOut('');
    discarding = true;
    clearDictationPreview();
  }

  function endListening() {
    if (!listening) return;
    listening = false; setMicState(false);
    if (!takeErr) micErrStreak = 0;   // only CONSECUTIVE hard errors count toward the pause
    if (discarding) { discarding = false; return; }   // teardown — no retry, no rearm, no status churn
    // hands-free: if this listen heard nothing, keep the loop alive (retry, then go passive).
    if (convoMode && !sentThisListen && !busyNow() && !speaking) { handleEmptyListen(); return; }
    // otherwise restore whatever status was showing before we grabbed the mic (a send already set
    // 'thinking…'/'working…' via Chat, so this only fires for a plain idle stop).
    // A diagnostic written by this listen OUTRANKS the restore — savedStatus was captured at startListening,
    // before the failure existed, so it can never carry it.
    if (!busyNow() && !speaking) setStatus(takeDiag() || savedStatus || (convoMode ? 'voice mode on' : 'online'));
    coordinatorEvent('onState', busyNow() ? 'thinking' : 'ready');
    if (coordinator && convoMode) maybeRearm();
  }

  // a final transcript from the mic — sent exactly like a typed message (busy/purpose/task/cost logic
  // is reused), in the chat the take was started in. The agent's spoken reply is driven by the 🔊 toggle in chat.js, not by this path.
  function submitTranscript(text) {
    if (discarding) return;   // teardown in progress — drop the buffered transcript, never send it
    const t = String(text || '').trim();
    if (spent) { heardOut(t); return; }   // Enter took these words: they go as that message, once
    // no words came of it (a dropped connection, a take cut off): the ones already shown are the person's, so they stay in the box, unsent (12-23)
    if (!t) { dictShown = ''; return; }   // endListening() handles the hands-free retry
    clearDictationPreview();
    if (spokenExit(t)) return;
    sentThisListen = true; emptyStreak = 0; micErrStreak = 0;
    // a dedicated "got it" cue (not the generic send click) so the user knows their words landed —
    // closes the perceived gap until the agent's first spoken word.
    if (typeof SFX !== 'undefined') (SFX.think || SFX.click)();
    let handled = false;
    try { handled = !!(coordinator && typeof coordinator.onTranscript === 'function' && coordinator.onTranscript(t)); } catch (_) {}
    if (handled) return;
    if (dictHome) sentThisListen = Composer.heard(dictHome.id, t);   // not sent (you are in another chat by now): hands-free listens again there
    else if (typeof Chat !== 'undefined' && Chat.send) Chat.send(t);
  }
  // -> true when these words ended voice mode: they are not a message
  function spokenExit(t) {
    // spoken exit: leave voice mode by voice. Loosened so STT variants land ("stop the voice mode",
    // "turn off voice mode please") while still needing an explicit verb + the word "voice".
    const norm = t.toLowerCase().replace(/[.!,?\s]+$/, '');
    // drop a small closed set of polite lead-ins so "okay, stop voice mode" / "can you turn off voice mode"
    // still match, then require an explicit verb DIRECTLY on "voice mode" — so a normal request that merely
    // mentions "voice" ("stop using that formal voice") no longer tears the session down by accident.
    const cmd = norm.replace(/^(?:ok(?:ay)?|hey|um|uh|so|please|yeah|now|can you|could you|would you|i want to|i'd like to|let'?s)[,\s]+/, '').trim();
    if (convoMode && (/^(?:exit|stop|end|leave|quit|turn off)\s+(?:the\s+|this\s+)?voice\s*mode\b/.test(cmd)
                      || /^(?:exit|leave)\s+(?:the\s+|this\s+)?voice\b/.test(cmd))) { savePref(LS_CONVO, false); stopConvo(); return true; }
    return false;
  }

  // mic button: interrupt the agent if it's talking (barge-in), else start/stop a listen. In voice
  // mode the loop manages re-opening; clicking just lets you jump in (or resume from passive).
  function onMicClick() {
    if (!canListen()) return;
    clearResumeCue();
    // A second click while the capability probe is still resolving cancels the queued take. Without this,
    // two quick clicks could open the microphone late, after the Commander believed they had stopped it.
    if (!coordinator && pendingListen && pendingListen.probe && !listening) { pendingListen = null; setStatus('online'); return; }
    // barge-in: interrupt whenever the agent is making OR about to make sound (talking() also covers the
    // neural-fetch gap, where `speaking` is still false but a reply is imminent) — the audible scope cancels it.
    if (talking()) {
      stopSpeaking('audible', 'microphone_button');
      const intent = {}; pendingListen = intent;
      setTimeout(() => {
        if (pendingListen !== intent) return;
        pendingListen = null;
        if (!busyNow() && !listening) startListening();
      }, 150);
      return;
    }
    if (convoMode) { if (!listening && !busyNow()) startListening(); return; }
    if (listening) stopListening(); else startListening();
  }

  function toggleListen() {
    if (!canListen()) return;
    if (listening) stopListening(); else startListening();
  }

  // OAuth/local live mode keeps authentication on the existing Chat/Codex path and deliberately selects
  // browser speech recognition for input, so the voice layer itself needs no transcription API credential.
  function startCoordinator(hooks) {
    micErrStreak = 0; unpauseMicLoop();
    if (!SR && typeof fetch === 'undefined') return false;
    coordinator = hooks || {};
    sttProvider = SR ? webSpeechProvider : nativeSpeechProvider;
    if (!convoMode) toggleVoiceMode();
    else if (!listening && !talking()) startListening();
    return true;
  }
  function stopCoordinator() { endSession('call_end', { lease: 'live' }); }   // the call's loop, its hooks and its hold end
  function pauseCoordinator() {
    coordinatorPaused = true;
    clearTimeout(rearmTimer); rearmTimer = null;
    if (listening) { discardDictation(); sttProvider.abort(); listening = false; setMicState(false); }
  }
  function resumeCoordinator() {
    unpauseMicLoop();
    if (coordinator && convoMode && !listening) startListening();
  }
  // The downloaded local speech surface owns its persistent microphone/VAD loop, but still needs the mature
  // reply-stream hooks (captions, speaking state, barge-in) from this module.
  function attachCoordinator(hooks) { coordinator = hooks || {}; return true; }
  function detachCoordinator() {
    // End the meter while its listener still exists so the panel receives the final zero sample.
    stopOutputMeter();
    coordinator = null; unpauseMicLoop();   // a pause belongs to the call that set it: the COMMS mic is never left dead
  }

  /* ======================================================================
     UI wiring
     ====================================================================== */

  /* STILL WAKE (world.js RENDER PACING, 2026-10-21): the floor draws a still scene 30/s and reads isSpeaking/isListening
     once per frame, but they flip HERE, from audio playback and STT callbacks, between frames — the hero's talk track, the
     listening ring at its feet and a bubble the voice holds up would otherwise land up to a still tick late. Every flip of
     `speaking` goes through setSpeaking and every flip of `listening` through setMicState, so both wake the floor first. */
  function wakeFloor() { if (typeof World !== 'undefined' && World && typeof World.voiceChanged === 'function') World.voiceChanged(); }
  function setMicState(on) {
    wakeFloor();
    if (!on) heardOut('');   // the take is over, however it ended: words an Enter still waits for go as they were shown
    if (!micBtn) return;
    micBtn.classList.toggle('rec', on);
    micBtn.title = on ? 'recording — click again to finish and send' : 'click to talk';
    micBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    micBtn.setAttribute('aria-label', on ? 'Recording, click again to finish and send' : 'Click to talk');
  }
  function setSpeaking(on) {
    wakeFloor();
    if (toggleBtn) toggleBtn.classList.toggle('speaking', on);
    // a spoken reply streams as several chunks — don't flip back to 'online' between them (draining),
    // and don't clobber a still-running task's 'working…' status.
    if (on) { if (!busyNow()) setStatus('speaking…'); }
    else if (!listening && !busyNow() && !draining()) setStatus('online');
  }
  function reflectToggle() {
    if (!toggleBtn) return;
    const on = speaker.isOn();
    toggleBtn.classList.toggle('off', !on);
    toggleBtn.innerHTML = on ? ICON.spkOn : ICON.spkOff;
    /* The pinned degrade reason OUTRANKS the plain on/off copy. This tooltip is the only sanctioned channel
       for voice-outage telemetry (#chat-status is run-state only), so overwriting it unconditionally left the
       station silent while asserting 'agent voice: ON' with no way to find out why — the exact 2026-07-07
       escape the fbMsg machinery exists to prevent. Every path that legitimately clears the reason calls
       clearNeuralCold()/noteNeuralOk() first, which empty fbMsg; init() did not, and it runs on agent focus,
       persona change and dossier apply. Guarding here covers every caller instead of one. */
    toggleBtn.title = (interruptionMessage ? interruptionMessage + ' ' : '') + ((on && fbMsg) ? fbMsg
      : (on ? 'agent voice: ON — click to mute' : 'agent voice: OFF — click to unmute'));
    toggleBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
    toggleBtn.setAttribute('aria-label', on ? 'Agent voice: on, click to mute' : 'Agent voice: off, click to unmute');
  }
  function reflectMode() {
    if (!modeBtn) return;
    modeBtn.classList.toggle('on', convoMode);
    modeBtn.innerHTML = convoMode ? ICON.modeLive : ICON.modePtt;
    modeBtn.title = convoMode
      ? 'voice mode: ON (hands-free) — click for push-to-talk'
      : 'voice mode: OFF (push-to-talk) — click for hands-free conversation';
    modeBtn.setAttribute('aria-pressed', convoMode ? 'true' : 'false');
    modeBtn.setAttribute('aria-label', convoMode ? 'Voice mode: on (hands-free), click for push-to-talk' : 'Voice mode: off (push-to-talk), click for hands-free');
  }
  // a refresh always drops hands-free to push-to-talk (the first listen needs a fresh click for mic
  // permission — we can't auto-open it). Instead of going silently quiet, pulse the mode button and hint so
  // resuming the conversation is one obvious tap. Cleared the moment the user engages voice again.
  function showResumeCue() {
    if (!modeBtn || !canListen()) return;
    resumePending = true;
    modeBtn.classList.add('resume');
    modeBtn.title = 'tap to resume hands-free voice mode';
    modeBtn.setAttribute('aria-label', 'Resume hands-free voice mode');
    setStatus('tap 🎙️ to resume voice mode');
  }
  function clearResumeCue() {
    if (!resumePending) return;
    resumePending = false;
    if (modeBtn) modeBtn.classList.remove('resume');
    reflectMode();   // restore the normal title/aria for the current mode
  }
  /* THE SPEAKER's ONE transition (voice-state.js speaker: the Commander's saved choice plus the sessions holding it on,
     never saved). Every writer goes through it and every change runs ONE fixed list, in order: a deliberate choice or a
     flip re-probes the neural path fresh (no cold-off or degrade reason survives it); going off silences every reply,
     thinking ones too; off always puts the speech note away; only the Commander turning it on warms the stock lines;
     and the key always redraws, so its tooltip can never claim ON over a muted speaker. */
  function setSpeaker(next) {
    const s = speaker.apply(next);
    if (s.explicit || s.changed) clearNeuralCold();
    if (!s.on) { if (s.was) stopSpeaking('all', 'speaker_off'); speakerOffClearsNote(); }
    else if (s.explicit && !s.was) prewarmVoice();   // quietly warm the stock lines so mutters/samples play instantly
    reflectToggle();
    return s.on;
  }
  function toggleSpeakReplies() {
    setSpeaker({ pref: !speaker.isOn() });   // the key flips what it shows: the Commander's choice, which ends any session's hold
    // the COMMS speaker key sounds like every other COMMS key (and the bottom docks): press(), not the Click_02 tick
    if (typeof SFX !== 'undefined') (SFX.press || SFX.click)();
  }
  function setSpeakReplies(on) { return setSpeaker({ pref: on !== false }); }   // /voice on|off: the Commander's choice too

  // init is called from app.js right after Chat.init — agentName seeds this agent's voice.
  function init(opts) {
    opts = opts || {};
    activeVoiceId = opts.name || 'agent';
    if (typeof opts.now === 'function') clock = opts.now;   // an injected clock for every cold-off and sentence deadline
    if (opts.personaId) activePersonaId = opts.personaId;
    // a fresh game session starts in push-to-talk (the toggle opts into hands-free). C4: any reply a PRIOR agent left is
    // cut before this one takes the mic; C3: hands-free's hold on the speaker ends with it, so it never carries across agents
    endSession('session_init'); emptyStreak = 0;
    inputEl = el('chat-input'); statusEl = el('chat-status');
    micBtn = el('chat-mic'); toggleBtn = el('voice-toggle'); modeBtn = el('voice-mode');

    if (micBtn) {
      if (!canListen()) micBtn.style.display = 'none';      // graceful degradation
      else {
        micBtn._hold = null; micBtn._skipClick = false;
        micBtn.onclick = () => { if (micBtn._skipClick) { micBtn._skipClick = false; return; } onMicClick(); };
        micBtn.innerHTML = ICON.mic;
        // Press-and-hold walkie-talkie on the existing mic button (hold >= 350ms → release stops & sends;
        // quick click < 350ms stays click-to-toggle). Bound once per element, state on micBtn so re-init stays in sync.
        if (micBtn.addEventListener && !micBtn._holdWired) {
          micBtn._holdWired = true;
          micBtn.addEventListener('pointerdown', e => {
            if (e && e.button != null && e.button !== 0) return;
            if (micBtn._hold || pendingListen || !canListen() || listening || talking() || convoMode || (busyNow() && !coordinator)) return;
            const hold = { start: Date.now(), pointer: e?.pointerId };
            micBtn._hold = micBtn._skipClick = hold;
            if (hold.pointer != null && micBtn.setPointerCapture) {
              try { micBtn.setPointerCapture(hold.pointer); } catch (_) { micBtn._hold = micBtn._skipClick = null; return; }
            }
            clearResumeCue();
            startListening();
          });
          const endHold = e => {
            const hold = micBtn._hold;
            if (!hold || hold.pointer !== e?.pointerId) return;
            micBtn._hold = null;
            const cancelled = e?.type === 'pointercancel' || e?.type === 'lostpointercapture';
            if (!convoMode && (cancelled || Date.now() - hold.start >= 350)) {
              if (pendingListen?.probe) pendingListen = null;
              if (listening && cancelled) { discardDictation(); sttProvider.abort(); setStatus(savedStatus || 'online'); }
              else if (listening) stopListening();
            }
            setTimeout(() => { if (micBtn?._skipClick === hold) micBtn._skipClick = false; }, 0);
          };
          micBtn.addEventListener('lostpointercapture', endHold);
          micBtn.addEventListener('pointerup', endHold);
          micBtn.addEventListener('pointercancel', endHold);
        }
      }
    }
    if (toggleBtn) {
      // The speaker toggle needs only Audio + fetch (neural playback) — it is NO LONGER hidden when
      // speechSynthesis is missing (the desktop WebView2 case, which has neural audio but no synth).
      if (!canSpeak()) toggleBtn.style.display = 'none';
      else { toggleBtn.onclick = () => toggleSpeakReplies(); reflectToggle(); }
    }
    if (modeBtn) {
      if (!canListen()) modeBtn.style.display = 'none';     // no STT → no hands-free
      else { modeBtn.onclick = () => toggleVoiceMode(); reflectMode(); }
    }
    // Escape always drops out of hands-free (never auto-arm on load — the first listen needs a click,
    // which also satisfies the browser mic-permission gesture).
    // (an Esc that dropped out of hands-free is marked used, so an offer panel over COMMS never also reads it as NOT NOW)
    if (!init._esc) { init._esc = true; document.addEventListener('keydown', e => { if (e.key === 'Escape' && convoMode) { e.preventDefault(); savePref(LS_CONVO, false); stopConvo(); } }); }
    // unlock browser audio on the first user gesture so the agent's voice is never silently swallowed after a reload
    if (!init._audio) { init._audio = true; ['pointerdown', 'keydown', 'touchstart'].forEach(ev => document.addEventListener(ev, armAudio, { capture: true })); }
    wireToolAcks();
    // were they hands-free last session? the refresh reset it — invite a one-tap resume (skipped during the
    // awakening, which owns the COMMS input). Never auto-starts; the click is the required mic-permission gesture.
    if (opts.resumeCue !== false && canListen() && loadPref(LS_CONVO, false)) showResumeCue();
    else clearResumeCue();
    // Browser feature detection cannot tell whether compressed cloud STT, bundled local PCM, or native
    // Windows dictation is the working leg. Ask the sidecar once per init; the mic still waits for a click.
    probeClassicStt();
    // if the speaker is already on for this agent AND the harness is configured, warm the stock lines now
    // (background, fire-and-forget) so the very first mutter/sample plays from cache. No key → no-op.
    prewarmedFor = null;   // new agent/persona → allow a fresh warm
    if (speaker.isOn()) prewarmVoice();
  }

  // let other code (or a future hotkey) retarget the active voice when the workstream's agent changes.
  function setAgent(name) { if (name) activeVoiceId = name; }
  // A personality change on the FOCUSED agent re-keys the words, never the session: init() tore down the reply,
  // dropped hands-free and its hold on the speaker, so editing a persona mid-call killed the call.
  function setPersona(personaId, name) {
    if (name) activeVoiceId = name;
    if (personaId && personaId !== activePersonaId) {
      activePersonaId = personaId; prewarmedFor = null;
      if (speaker.isOn()) prewarmVoice();   // init() warmed the new persona's stock lines; keep that
    }
  }

  // is the agent going to SPEAK this reply? true when the speaker toggle is on and this environment can
  // play neural audio (Audio + fetch) — NOT gated on speechSynthesis anymore. chat.js uses this to decide
  // whether a conversational turn is "voice mode" (short/casual spoken reply) vs "type mode" (written).
  function isOn() { return !!(speaker.isOn() && canSpeak()); }

  return {
    recordSpeechEvent, speechDiagnostics: () => speechDiagnostics.map(event => Object.assign({}, event)),
    isReplyPending: () => draining(),
    openReply, cancelReply, replies: () => registry.live().map(reply => reply.handle),
    init, speak, speakChunk, endReply, mutter, ambientLine, setAgent, setPersona, isOn, setSpeakReplies,
    startListening, stopListening, finishTake, takeNow, toggleListen, stopSpeaking,
    toggleVoiceMode, stopConvo, endSession, onTurnEnd,
    canListen, canSpeak, startCoordinator, stopCoordinator, pauseCoordinator, resumeCoordinator, attachCoordinator, detachCoordinator,
    canOAuthLive: () => !!SR || typeof fetch !== 'undefined', personaId: () => activePersonaId,
    setLocalTts, voiceChoice, localVoiceId, setVoiceChoice, voiceLabel, rememberVoiceLabels, currentAgentId, microphoneHelp,
    voiceEffect, setVoiceEffect, playbackChain: () => lastChain,
    /* LIVE VOICE MUST ARRIVE AUDIBLE. Opening a hands-free session with the speaker muted is a room where you talk and
       nothing answers. Hands-free leases the speaker in toggleVoiceMode(); Local Live leases it for its call. A lease is
       its owner's alone and never saved: giving it back returns the speaker to the Commander's own choice (one made
       mid-call ends every lease and is kept), and a page that dies mid-call reloads to that choice, never a forced ON. */
    leaseSpeaker: owner => setSpeaker({ lease: owner }), releaseSpeaker: owner => setSpeaker({ release: owner }),
    speakerState: () => speaker.state(),
    // Which transcription engine is ACTUALLY selected right now ('recorder' | 'web' | 'native'). A UI that
    // names the engine has to read it rather than re-derive the selection rule, or the label drifts from
    // the truth the moment the ladder changes.
    sttEngine: () => (sttProvider && sttProvider.name) || '',
    isListening: () => listening, isSpeaking: () => speaking, inVoiceMode: () => convoMode
  };
})();
