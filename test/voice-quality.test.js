/* node test/voice-quality.test.js — verifies the voice-quality-1216 improvements across
   sidecar/speech-hygiene.js, sidecar/local-voice.js, sidecar/media-service.js,
   frontend/app/voice-live.js, frontend/app/voice.js, and frontend/app/voice-worklet.js. */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const hygiene = require('../sidecar/speech-hygiene.js');
const localVoice = require('../sidecar/local-voice.js');
const { makeMediaService } = require('../sidecar/media-service.js');
const { bootVoice, chatReply, liveWindow } = require('./helpers/voice-rig.js');

const ROOT = path.join(__dirname, '..');
const tick = (ms = 10) => new Promise(r => setTimeout(r, ms));
async function until(pred, ms) {
  for (let w = 0; w < ms && !pred(); w += 10) await tick(10);
  return pred();
}

(async () => {
  // ---- 1. sidecar/speech-hygiene.js ----
  {
    A.eq(hygiene.cleanTranscript('[BLANK_AUDIO]'), '', 'strips blank audio marker');
    A.eq(hygiene.cleanTranscript('[MUSIC] Hello station [SILENCE]'), 'Hello station', 'strips inline markers, keeps real speech');
    A.eq(hygiene.cleanTranscript('(applause)'), '', 'strips standalone parenthesized noise marker');
    A.eq(hygiene.cleanTranscript('Thanks for watching!'), '', 'filters YouTube phantom hallucination');
    A.eq(hygiene.cleanTranscript('Subtitles by the Amara.org community'), '', 'filters subtitle attribution hallucination');
    A.eq(hygiene.cleanTranscript('you you you you'), '', 'filters single-word repetition loop');
    A.eq(hygiene.cleanTranscript('thank you thank you thank you'), '', 'filters two-word repetition loop');
    // A person who repeats a word is heard: 0.17's loop filter threw "Stop, stop, stop, stop!" away and the agent worked on
    for (const said of ['Stop, stop, stop, stop!', 'Stop it! Stop it! Stop it!', 'Wait wait wait wait', 'Hold on, hold on, hold on!', 'Cancel. Cancel. Cancel. Cancel.',
      'Never mind, never mind, never mind.', 'No, no, no, no.', 'Go go go go!', 'Yes yes yes yes', 'Zero zero zero zero', '7 7 7 7', 'Okay okay okay okay', 'stop '.repeat(40).trim()]) {
      A.eq(hygiene.cleanTranscript(said), said, 'a word repeated on purpose passes: ' + said.slice(0, 40));
      A.eq(hygiene.cleanTranscript(said, { rms: 0.004 }), said, 'also when it is said softly: ' + said.slice(0, 40));
    }
    for (const loop of ['the the the the the', 'Um um um um', 'mm mm mm mm', 'thank you '.repeat(30), 'so '.repeat(60), 'and then '.repeat(20)]) {
      A.eq(hygiene.cleanTranscript(loop, { rms: 0.04 }), '', 'a loop of the speech model is still noise: ' + loop.slice(0, 40));
    }
    for (const soft of ['Okay.', 'OK', 'Thanks.', 'Bye.']) A.eq(hygiene.cleanTranscript(soft, { rms: 0.004 }), soft, 'a soft answer is still an answer: ' + soft);
    A.eq(hygiene.cleanTranscript('... --- !!!'), '', 'filters punctuation-only output');
    A.eq(hygiene.cleanTranscript('thank you', { rms: 0.004 }), '', 'filters quiet-PCM phantom phrase');
    A.eq(hygiene.cleanTranscript('thank you', { rms: 0.04 }), 'thank you', 'preserves spoken thank you at normal energy');
    A.eq(hygiene.cleanTranscript('approve', { rms: 0.004 }), 'approve', 'preserves real short approval command even when quiet');
    A.eq(hygiene.cleanTranscript('stop', { rms: 0.004 }), 'stop', 'preserves real short stop command');

    // Acoustic impulse rejection: 1 loud pop sample in 0.5s of silence must NOT wake Whisper
    const pop = new Float32Array(8000);
    pop[1000] = 0.9;
    A.eq(hygiene.hasSustainedSpeechEnergy(pop, 16000), false, 'rejects single-sample mechanical pop');
    const voiced = new Float32Array(8000);
    for (let i = 1000; i < 3000; i++) voiced[i] = 0.08 * Math.sin(i * 0.12);
    A.eq(hygiene.hasSustainedSpeechEnergy(voiced, 16000), true, 'accepts sustained voiced segment');

    // Vocabulary hint sanitization strips secrets and URLs (assembled at runtime so no literal key shape sits in source)
    const fakeOai = ['sk', 'proj', 'abc123456789'].join('-');
    const fakeGroq = ['gsk', 'xyz987654321'].join('_');
    const hint = hygiene.sanitizeHint('StarNet, Nova, https://secret.example/a, ' + fakeOai + ', Nova, ' + fakeGroq + ', voice-live.js');
    A.ok(hint.includes('StarNet') && hint.includes('Nova') && hint.includes('voice-live.js'), 'keeps safe station terms: ' + hint);
    A.ok(!hint.includes(fakeOai) && !hint.includes(fakeGroq) && !/https?:\/\//i.test(hint), 'strips keys and URLs from Whisper hint: ' + hint);
    A.eq(hint.split('Nova').length - 1, 1, 'deduplicates repeated hint terms');
  }

  // ---- 2. sidecar/local-voice.js configurable ASR model ----
  {
    const prev = process.env.STARNET_LOCAL_ASR_MODEL;
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-asr-model-'));
    try {
      delete process.env.STARNET_LOCAL_ASR_MODEL;
      A.eq(localVoice._configuredAsrModel(), 'Xenova/whisper-tiny.en', 'default local ASR model stays whisper-tiny.en');
      process.env.STARNET_LOCAL_ASR_MODEL = 'Xenova/whisper-base.en';
      A.eq(localVoice._configuredAsrModel(), 'Xenova/whisper-base.en', 'valid owner/repo slug selects alternate local ASR model');
      A.eq(localVoice.status().asrModel, 'Xenova/whisper-base.en', 'status() reports configured asrModel');
      A.eq(localVoice._whisperCached(tmp), false, 'uncached alternate model reads false');
      const onnx = path.join(tmp, 'transformers', 'Xenova', 'whisper-base.en', 'onnx');
      fs.mkdirSync(onnx, { recursive: true });
      fs.writeFileSync(path.join(onnx, 'encoder_model_quantized.onnx'), 'enc');
      fs.writeFileSync(path.join(onnx, 'decoder_model_merged_quantized.onnx'), 'dec');
      A.eq(localVoice._whisperCached(tmp), true, 'cached alternate model is detected on disk');
      process.env.STARNET_LOCAL_ASR_MODEL = '../escape/model';
      A.eq(localVoice._configuredAsrModel(), 'Xenova/whisper-tiny.en', 'path traversal slug falls back to default');
    } finally {
      if (prev === undefined) delete process.env.STARNET_LOCAL_ASR_MODEL;
      else process.env.STARNET_LOCAL_ASR_MODEL = prev;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  // ---- 3. sidecar/media-service.js Whisper prompt hint + hallucination hygiene ----
  {
    const bodies = [];
    let replyText = 'Update voice-live.js now.';
    const media = makeMediaService({
      workspaces: os.tmpdir(),
      fetch: async (_url, init) => {
        bodies.push(Buffer.from(init.body).toString('utf8'));
        return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ text: replyText }) };
      },
      providerRuntimeKey: p => (p === 'groq' ? ['groq', 'test', 'cred'].join('_') : ''),
      credentialFor: () => ({ key: '', rank: '' }),
      endpointFor: () => 'https://api.groq.com/openai/v1',
      localVoice: { status: () => ({ available: false }) },
      nativeStt: { status: () => ({ available: false }) },
      edgetts: { enabled: () => false },
      logger: { log() {}, warn() {}, error() {} },
      now: () => 1000
    });
    const fakeSecret = ['sk', 'secretkey999999'].join('-');
    const r1 = await media.transcribeAudioBuffer(Buffer.from('fake-webm'), 'webm', '', {
      hint: 'StarNet, Nova, ' + fakeSecret + ', voice-live.js'
    });
    A.eq(r1.ok, true, 'Groq Whisper leg succeeds');
    A.eq(r1.text, 'Update voice-live.js now.', 'keeps clean transcript');
    A.ok(bodies[0].includes('name="prompt"') && bodies[0].includes('StarNet, Nova, voice-live.js'), 'multipart upload includes sanitized Whisper prompt hint');
    A.ok(!bodies[0].includes(fakeSecret), 'secret stripped before Whisper multipart prompt');

    replyText = '[BLANK_AUDIO] Thanks for watching!';
    const r2 = await media.transcribeAudioBuffer(Buffer.from('fake-webm'), 'webm', '');
    A.eq(r2.ok, true, 'hallucinated output degrades to empty cleanly');
    A.eq(r2.text, '', 'hallucination cleaned to empty string');
  }

  // ---- 4. frontend/app/voice-live.js natural spoken approvals, impulsive-click guard, AUTO endpoint, AudioWorklet ----
  {
    const src = fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'voice-live.js'), 'utf8');
    // Natural approval phrasing via the real extracted approval controller
    const aStart = src.indexOf('  const approvalSubmissions = new Set();');
    const aEnd = src.indexOf('  /* THE CALL IS BOUND', aStart);
    A.ok(aStart > 0 && aEnd > aStart && aEnd - aStart < 4000, 'bounded approval slice stays under 4000 chars');
    const Channels = require('../frontend/app/channels.js');
    const testApproval = (phrase, expectDecision) => {
      Channels.reset();
      const ws = { id: 'w1', agentId: 'lead' };
      Channels.begin(ws.id, 1000); Channels.setRunId(ws.id, 'run-1');
      Channels.setPending(ws.id, { promptId: 'p1', tool: 'fs.write' }, 2000);
      const calls = [];
      const Chat = { answerConsent: (_p, _w, d) => { calls.push(d); return Promise.resolve({ appliedDecision: d }); } };
      // eslint-disable-next-line no-new-func
      const fn = new Function('Workstreams', 'Channels', 'Chat', 'App', 'speakLocal', 'refreshTask',
        "let active = true, sessionSeq = 1, boundWsId = 'w1';\n" + src.slice(aStart, aEnd) + '\nreturn approvalCommand;')(
        { active: () => ws }, Channels, Chat, null, () => {}, () => {}
      );
      const handled = fn(phrase);
      return new Promise(res => setImmediate(() => res({ handled, decision: calls[0] || '' })));
    };
    for (const [phrase, expect] of [
      ['yes, approve it', 'once'],
      ['sure, go ahead', 'once'],
      ['yeah go ahead and run it', 'once'],
      ['please allow once', 'once'],
      ['yes, always allow it', 'always'],
      ['no, deny it', 'deny'],
      ["don't approve", 'deny'],
      ["no, don't run that", 'deny']
    ]) {
      const r = await testApproval(phrase, expect);
      A.eq(r.handled, true, 'approval handled: ' + phrase);
      A.eq(r.decision, expect, 'approval decision for "' + phrase + '"');
    }
    for (const ambiguous of ['maybe', 'maybe approve', 'not sure if we should approve', 'approve later please']) {
      const r = await testApproval(ambiguous, '');
      A.eq(r.handled, false, 'ambiguous phrase does NOT trigger approval: ' + ambiguous);
    }

    // Impulsive mechanical click during playback does NOT trigger barge-in
    const env = liveWindow({ leg: 'models' });
    env.Voice.init({ name: 'Tester' });
    env.Voice.setSpeakReplies(true);
    await tick(20);
    await env.VoiceLive.start(false);
    const run = chatReply(env.Voice);
    run.say('Agent is currently explaining the fix.');
    env.w.skew += 1000;
    const proc = env.w.processors[env.w.processors.length - 1];
    // Synthetic sharp mechanical click: single 0.95 spike + high-frequency alternating tail (crest > 10, ZCR > 0.5)
    const clickFrame = new Float32Array(2048);
    for (let i = 0; i < clickFrame.length; i++) clickFrame[i] = (i % 2 === 0 ? 1 : -1) * 0.015;
    clickFrame[500] = 0.95;
    for (let k = 0; k < 10; k++) {
      env.w.skew += 2048 / 48000 * 1000;
      proc.onaudioprocess({ inputBuffer: { getChannelData: () => clickFrame } });
    }
    A.eq(run.speech.state, 'open', 'impulsive high-crest click during playback does not falsely barge-in');
    // Sustained speech (10 frames) still barges in cleanly
    A.ok(env.w.onset(10), 'sustained speech still barges in over playback');
    A.eq(run.speech.state, 'cancelled', 'sustained speech cancels audible playback');
    env.VoiceLive.end();

    // AudioWorkletNode path wires when audioWorklet is supported
    let workletModule = '', workletPort = null;
    const workletEnv = liveWindow({
      leg: 'models',
      configure(sb) {
        const BaseAC = sb.AudioContext;
        sb.AudioWorkletNode = class {
          constructor(_ctx, name) { this.name = name; this.port = { onmessage: null }; workletPort = this.port; }
          connect() {} disconnect() {}
        };
        sb.AudioContext = class extends BaseAC {
          constructor() {
            super();
            this.audioWorklet = { addModule: async url => { workletModule = url; } };
          }
        };
        sb.window.AudioContext = sb.AudioContext;
        sb.window.AudioWorkletNode = sb.AudioWorkletNode;
      }
    });
    workletEnv.Voice.init({ name: 'Tester' });
    await tick(20);
    await workletEnv.VoiceLive.start(false);
    A.eq(workletModule, 'app/voice-worklet.js', 'Local Live loads app/voice-worklet.js when AudioWorklet is available');
    A.ok(!!workletPort && typeof workletPort.onmessage === 'function', 'AudioWorklet port onmessage is wired');
    workletEnv.w.skew += 1000;
    for (let i = 0; i < 4; i++) {
      workletEnv.w.skew += 2048 / 48000 * 1000;
      workletPort.onmessage({ data: new Float32Array(2048).fill(0.1) });
    }
    A.eq(workletEnv.node('lv-state').textContent, 'HEARING', 'AudioWorklet PCM chunks drive VAD onset cleanly');
    workletEnv.VoiceLive.end();
    A.eq(workletPort.onmessage, null, 'AudioWorklet port handler cleaned up on teardown');
  }

  // ---- 5. frontend/app/voice.js coding speakable(), de-dupe, V-ACK via U.bus, X-STT-Hint, hold-to-talk ----
  {
    const ttsTexts = [];
    const sttHeaders = [];
    const busHandlers = {};
    const listeners = {};
    const micEl = {
      id: 'chat-mic', value: '', textContent: '', title: '', innerHTML: '', style: {},
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute() {}, getAttribute() {}, onclick: null,
      addEventListener(ev, fn) { (listeners[ev] = listeners[ev] || []).push(fn); }
    };
    const mk = id => ({
      id, value: '', textContent: '', title: '', innerHTML: '', style: {}, options: [{ textContent: 'NOVA' }],
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      setAttribute() {}, getAttribute() {}, addEventListener() {}, onclick: null
    });
    const nodes = { 'chat-mic': micEl, 'chat-input': mk('chat-input'), 'chat-status': mk('chat-status'), 'voice-toggle': mk('voice-toggle'), 'comms-agent-select': mk('comms-agent-select') };
    let nowMs = 50000;
    class FakeAudio {
      constructor() { this.volume = 1; this.playbackRate = 1; }
      play() { setTimeout(() => { this.onplay && this.onplay(); setTimeout(() => { this.onended && this.onended(); }, 0); }, 0); return Promise.resolve(); }
      pause() {}
    }
    class FakeMR {
      static isTypeSupported() { return true; }
      constructor() { this.state = 'inactive'; this.mimeType = 'audio/webm'; }
      start() { this.state = 'recording'; }
      stop() {
        if (this.state !== 'inactive') {
          this.state = 'inactive';
          this.ondataavailable && this.ondataavailable({ data: { size: 16 } });
          setTimeout(() => { this.onstop && this.onstop(); }, 0);
        }
      }
    }
    const sandbox = {
      window: {},
      document: { getElementById: id => nodes[id] || null, addEventListener() {} },
      navigator: { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) } },
      location: { search: '?stt=recorder' },
      localStorage: (() => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); }, removeItem: k => { delete m[k]; } }; })(),
      MediaRecorder: FakeMR, Audio: FakeAudio, AbortController,
      Blob: class { constructor(parts, o) { this.size = parts && parts.length ? 16 : 0; this.type = (o && o.type) || ''; } },
      URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
      Date: class extends Date { static now() { return nowMs; } },
      setTimeout, clearTimeout, setInterval, clearInterval,
      console: { log() {}, warn() {}, error() {} },
      U: { bus: { on(ev, fn) { (busHandlers[ev] = busHandlers[ev] || []).push(fn); }, emit(ev, p) { (busHandlers[ev] || []).forEach(fn => fn(p)); } } },
      Chat: { isBusy: () => false, status() {}, send() {}, autoGrowInput() {} },
      Workstreams: { active: () => ({ id: 'ws-1', agentId: 'nova', title: 'Voice Tuning' }), activeId: () => 'ws-1', get: () => ({ id: 'ws-1', agentId: 'nova', title: 'Voice Tuning' }) },
      SFX: { open() {}, click() {}, think() {}, boot() {}, press() {} },
      Personas: { DEFAULT_ID: 'professional', get: () => ({ ttsVoice: 'Algenib', ttsSpeed: 1 }) },
      Harness: { getKey: () => '', getProv: () => 'openrouter', configured: () => false },
      fetch: async (url, init) => {
        if (String(url).includes('/api/tts')) {
          ttsTexts.push(JSON.parse(init.body).text);
          return { ok: true, status: 200, headers: { get: k => (/content-type/i.test(k) ? 'audio/wav' : '') }, blob: async () => ({ size: 32 }) };
        }
        if (String(url).includes('/api/stt')) {
          new Headers(init.headers);   // reject invalid HTTP header values as a browser would
          sttHeaders.push(init.headers || {});
          return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({ text: 'check voice live' }) };
        }
        return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => ({}) };
      }
    };
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    const { Voice } = bootVoice(sandbox);
    Voice.init({ name: 'Nova', personaId: 'professional' });
    Voice.setSpeakReplies(true);

    // 5a. Coding-aware speakable() + <think> stripping + consecutive sentence de-dupe
    const r = Voice.openReply({ owner: 'ws-1', agentId: 'nova' });
    Voice.speakChunk(r, '<think>secret reasoning</think>Updated frontend/app/voice-live.js and C:\\Users\\andro\\README.md plus /tmp/a1b2c3d4e5f67890.bin.', 'Nova');
    Voice.speakChunk(r, 'All tests are passing now.', 'Nova');
    Voice.speakChunk(r, 'All tests are passing now.', 'Nova');   // duplicate sentence → skipped
    Voice.endReply(r);
    await until(() => !Voice.isReplyPending(), 1000);
    A.eq(ttsTexts.length, 2, 'consecutive duplicate sentence is skipped');
    A.ok(!ttsTexts[0].includes('secret reasoning'), 'strips <think> block before TTS');
    A.ok(ttsTexts[0].includes('voice live dot js') && ttsTexts[0].includes('Readme dot md'), 'speaks short readable basenames: ' + ttsTexts[0]);
    A.ok(ttsTexts[0].includes('that file'), 'keeps "that file" for opaque hash path: ' + ttsTexts[0]);

    // 5b. V-ACK: first tool call on an open spoken reply speaks once; second tool call & background runs stay silent
    ttsTexts.length = 0;
    const openRun = Voice.openReply({ owner: 'ws-1', agentId: 'nova' });
    sandbox.U.bus.emit('agent.tool_call', { runId: 'r-100', agentId: 'nova', callId: 'c1', name: 'shell.exec' });
    await until(() => ttsTexts.length === 1 && !Voice.isReplyPending(), 1000);
    A.eq(ttsTexts[0], 'Running that now.', 'first tool call emits in-character spoken ack');
    sandbox.U.bus.emit('agent.tool_call', { runId: 'r-100', agentId: 'nova', callId: 'c2', name: 'fs.read' });
    await tick(30);
    A.eq(ttsTexts.length, 1, 'second tool call in same run does not repeat ack');
    Voice.endReply(openRun);
    sandbox.U.bus.emit('agent.run.end', { runId: 'r-100' });
    // Background worker with no open spoken reply never blurts
    sandbox.U.bus.emit('agent.tool_call', { runId: 'r-bg', agentId: 'worker-9', callId: 'c3', name: 'web.search' });
    await tick(30);
    A.eq(ttsTexts.length, 1, 'background tool call with no open reply stays silent');

    const speech = Voice.openReply({ owner: 'ws-1', agentId: 'nova' });
    Voice.speakChunk(speech, 'I finished 3/5 checks on 12/17/2026. Choose yes/no and open app/voice.js.', 'Nova');
    Voice.endReply(speech);
    await until(() => !Voice.isReplyPending(), 1000);
    const words = ttsTexts.join(' ');
    A.ok(words.includes('3/5') && words.includes('12/17/2026') && words.includes('yes/no') && words.includes('voice dot js'), 'dates and choices survive beside a filename at sentence end: ' + words);

    // 5c. Press-and-hold walkie-talkie on #chat-mic + X-STT-Hint header
    nodes['comms-agent-select'].options.push({ textContent: '医院' });
    sandbox.Workstreams.active = () => ({ id: 'ws-1', title: 'Private project — plan' });
    (listeners.pointerdown || []).forEach(fn => fn({ button: 0 }));
    await until(() => Voice.isListening(), 500);
    await tick(20);   // let async getUserMedia resolve and MediaRecorder enter recording state
    nowMs += 450;   // held >= 350ms
    (listeners.pointerup || []).forEach(fn => fn());
    await until(() => sttHeaders.length === 1 && !Voice.isListening(), 1000);
    A.eq(sttHeaders.length, 1, 'hold-to-talk release submits one /api/stt request');
    A.ok(!JSON.stringify(sttHeaders).includes('Private project'), 'freeform chat titles stay out of cloud transcription');
    A.ok(String(sttHeaders[0]?.['X-STT-Hint'] || '').includes('StarNet') && String(sttHeaders[0]['X-STT-Hint'] || '').includes('Nova'),
      'cloud STT request carries station X-STT-Hint header: ' + JSON.stringify(sttHeaders[0]));

    // The desktop page crosses origins. The station's existing JSON STT route carries the hint without custom headers.
    let desktop;
    sandbox.Harness.isDesktop = () => true;
    sandbox.FileReader = class { readAsDataURL() { this.result = 'data:audio/webm;base64,YWJj'; this.onload(); } };
    const fetch = sandbox.fetch;
    sandbox.fetch = (url, init) => {
      if (url === '/api/stt') desktop = init;
      return fetch(url, init);
    };
    (listeners.pointerdown || []).forEach(fn => fn({ button: 0 }));
    await tick(20);
    nowMs += 450;
    (listeners.pointerup || []).forEach(fn => fn());
    await until(() => !Voice.isListening(), 1000);
    A.eq(desktop.headers, { 'Content-Type': 'application/json' }, 'desktop needs no new CORS header');
    const payload = JSON.parse(desktop.body);
    A.eq([payload.audio, payload.format, payload.hint], ['YWJj','webm',sttHeaders[0]['X-STT-Hint']], 'desktop sends the same vocabulary with the audio');
    let completeRead;
    sandbox.FileReader = class { readAsDataURL() { completeRead = () => { this.result='data:audio/webm;base64,YWJj'; this.onload(); }; } };
    const priorRequests=sttHeaders.length;
    (listeners.pointerdown || []).forEach(fn => fn({ button: 0 }));
    await tick(20);
    nowMs += 450;
    (listeners.pointerup || []).forEach(fn => fn());
    await until(() => !!completeRead, 500);
    Voice.endSession('disconnect');
    completeRead();
    await tick(20);
    A.eq(sttHeaders.length,priorRequests,'disconnect during desktop conversion never transmits the cancelled clip');
    sandbox.Harness.isDesktop = () => false;
    sandbox.fetch = fetch;

    // Quick click (< 350ms) keeps recording open as click-to-talk
    (listeners.pointerdown || []).forEach(fn => fn({ button: 0 }));
    await until(() => Voice.isListening(), 500);
    nowMs += 80;
    (listeners.pointerup || []).forEach(fn => fn());
    micEl.onclick();   // trailing synthetic click must NOT immediately cancel
    A.eq(Voice.isListening(), true, 'quick tap keeps click-to-talk recording active');
    Voice.stopListening();
    await until(() => !Voice.isListening(), 1000);
  }

  for (const action of ['tap twice', 'release hold', 'cancel', 'lose capture', 'tap once']) {
    const e = liveWindow(), events = {}, mic = e.node('chat-mic');
    const emit = type => events[type]?.({ pointerId: 4, button: 0, type });
    mic.addEventListener = (type, fn) => { events[type] = fn; };
    let captured = null, resolveStatus, clock = 1000;
    mic.setPointerCapture = id => { captured = id; };
    e.sandbox.Date = class extends Date { static now() { return clock; } };
    const original = e.sandbox.fetch;
    e.sandbox.fetch = (url, init) => url === '/api/stt/status' ? new Promise(r => { resolveStatus = r; }) : original(url, init);
    e.Voice.init({ name: 'Tester', resumeCue: false });
    const press = () => {
      emit('pointerdown');
      clock += action === 'release hold' ? 500 : 50;
      if (action === 'cancel') emit('pointercancel');
      else if (action === 'lose capture') emit('lostpointercapture');
      else { emit('pointerup'); mic.onclick(); }
    };
    press();
    if (action === 'tap twice') press();
    resolveStatus({ ok: true, json: async () => ({ preferred: 'none' }) });
    await tick(10);
    A.eq([captured, e.w.mics.length], [4, action === 'tap once' ? 1 : 0], 'delayed mic check: ' + action);
    e.Voice.endSession('disconnect');
  }

  // ---- 6. voice-worklet.js registers processor cleanly ----
  {
    const workletSrc = fs.readFileSync(path.join(ROOT, 'frontend', 'app', 'voice-worklet.js'), 'utf8');
    let registeredName = '', ProcessorCtor = null;
    vm.runInNewContext(workletSrc, {
      AudioWorkletProcessor: class { constructor() { this.port = { messages: [], postMessage(d) { this.messages.push(d); } }; } },
      registerProcessor: (name, ctor) => { registeredName = name; ProcessorCtor = ctor; },
      Float32Array
    });
    A.eq(registeredName, 'starnet-pcm-capture', 'worklet registers starnet-pcm-capture');
    const p = new ProcessorCtor();
    for (let i = 0; i < 16; i++) p.process([[new Float32Array(128).fill(0.2)]]);   // 16 * 128 = 2048
    A.eq(p.port.messages.length, 1, 'accumulates 128-sample render quanta into one 2048-sample chunk');
    A.eq(p.port.messages[0].length, 2048, 'chunk length matches ScriptProcessor cadence');
  }

  A.report('voice-quality.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
