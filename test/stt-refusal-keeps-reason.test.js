/* node test/stt-refusal-keeps-reason.test.js — a failed transcription names the provider that was ASKED, not a leg that sent nothing.

   The 0.15.5 candidate added Mistral, Together and Gemini to the transcription ladder. Gemini documents no WebM audio, so
   its leg refuses a WebM clip here and sends nothing. That refusal overwrote the reason of the leg that had really asked
   its provider: with a Groq or OpenAI key beside a Gemini key, a rate limit or a refused key read
   "gemini: cannot take webm audio" on the mic and in a channel's voice-note line (v0.15.4 named the Groq / OpenAI error).
   The rule: a leg that refuses a clip here, with nothing sent, never replaces the reason of a leg that asked its provider.
   When no leg asked a provider, that refusal is the reason, as before. Which providers are asked, and in what order,
   does not change. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { makeMediaService } = require('../sidecar/media-service.js');
const { stationConsumers } = require('./helpers/credential-store-sandbox.js');

const roots = [];
// station: { keys, baseUrls, page } (what the credential store holds). answer(url): the fake provider's reply. local: is the built-in engine there
async function service(calls, station, answer, local) {
  const workspaces = await fsp.mkdtemp(path.join(os.tmpdir(), 'starnet-sttreason-'));
  roots.push(workspaces);
  return makeMediaService({
    workspaces, fs, fsp,
    fetch: async (url) => { calls.push(String(url)); return answer(String(url)); },
    edgetts: { enabled: () => false, resolveVoice: () => 'v', synth: async () => Buffer.alloc(0) },
    localVoice: { status: () => ({ available: !!local }), defaultVoice: () => 'v', edgeVoiceFor: () => 'v', transcribe: async () => 'local words' },
    nativeStt: { status: () => ({ available: false }) },
    readBody: async () => '{}',
    readBodyBuffer: async req => req.__body,
    ...stationConsumers(station).media,
    normalizeProviderId: v => String(v || '').trim().toLowerCase(),
    env: () => '', processEnv: {}, redact: String, logger: { error() {}, warn() {}, log() {} },
    now: () => 1784000000000
  });
}
const refuse = (status, body) => () => ({ ok: false, status, text: async () => body });
const BASES = { groq: 'https://groq.invalid/v1', openai: 'https://openai.invalid/v1', openrouter: 'https://openrouter.invalid/v1',
  mistral: 'https://mistral.invalid/v1', together: 'https://together.invalid/v1', gemini: 'https://gemini.invalid/v1beta' };
const station = keys => ({ keys, baseUrls: BASES });
const clip = Buffer.from('webm-bytes');
const hosts = calls => calls.map(u => new URL(u).host);

(async () => {
  // ---- a leg that asked its provider keeps its reason; Gemini's WebM refusal never replaces it ----
  {
    const calls = [];
    const svc = await service(calls, station({ groq: 'groq-key', gemini: 'gemini-key' }), refuse(429, 'slow down'));
    const r = await svc.transcribeAudioBuffer(clip, 'webm');
    A.eq(r.ok, false, 'a rate-limited Groq and a Gemini that takes no WebM: no transcription');
    A.eq(r.reason, 'groq: whisper-large-v3-turbo 429 — slow down', 'the reason names Groq\'s rate limit (was "gemini: cannot take webm audio")');
    A.eq(hosts(calls), ['groq.invalid'], 'Groq was asked, Gemini was sent nothing: the same requests as before');
    A.eq([r.outcome.engine, r.outcome.code], ['groq', 'rate_limited'], 'the typed outcome names it too');
    A.eq(r.outcome.legs.map(l => [l.engine, l.code]), [['groq', 'rate_limited'], ['gemini', 'bad_input']], 'and still lists every leg, the Gemini refusal included');
  }
  {
    const calls = [];
    const svc = await service(calls, station({ openai: 'openai-key', gemini: 'gemini-key' }), refuse(401, 'bad key'));
    const r = await svc.transcribeAudioBuffer(clip, 'webm');
    A.eq(r.reason, 'openai: whisper-1 401 — bad key', 'a refused OpenAI key is named (was "gemini: cannot take webm audio")');
    A.eq(hosts(calls), ['openai.invalid'], 'only OpenAI was asked');
  }
  {
    const calls = [];
    const svc = await service(calls, station({ groq: 'groq-key', openai: 'openai-key', gemini: 'gemini-key' }), u => (/groq/.test(u) ? refuse(429, 'slow down') : refuse(500, 'boom'))());
    const r = await svc.transcribeAudioBuffer(clip, 'webm');
    A.eq(r.reason, 'openai: whisper-1 500 — boom', 'the LAST leg that asked its provider is the reason, as it always was');
    A.eq(hosts(calls), ['groq.invalid', 'openai.invalid'], 'Groq, then OpenAI: the order is unchanged');
  }
  {
    // the gap legs (Mistral, Together) ask their providers too
    const calls = [];
    const svc = await service(calls, station({ mistral: 'mistral-key', together: 'together-key', gemini: 'gemini-key' }), refuse(503, 'busy'));
    const r = await svc.transcribeAudioBuffer(clip, 'webm');
    A.eq(r.reason, 'together: openai/whisper-large-v3 503 — busy', 'a busy Together is named (was "gemini: cannot take webm audio")');
    A.eq(hosts(calls), ['mistral.invalid', 'together.invalid'], 'Mistral, then Together; Gemini was sent nothing');
  }
  {
    // the OpenRouter leg (audio-in chat) asks its provider once per model
    const calls = [];
    const svc = await service(calls, station({ openrouter: 'sk-or-v1-key', gemini: 'gemini-key' }), refuse(402, 'no credits'));
    const r = await svc.transcribeAudioBuffer(clip, 'webm');
    A.ok(/ → openrouter 402 — no credits$/.test(r.reason), 'an OpenRouter refusal is named (was "gemini: cannot take webm audio"): ' + r.reason);
    A.ok(calls.length >= 1 && hosts(calls).every(h => h === 'openrouter.invalid'), 'only OpenRouter was asked: ' + calls.join(' '));
  }
  {
    // a request that never got an answer was still a leg that asked
    const calls = [];
    const svc = await service(calls, station({ groq: 'groq-key', gemini: 'gemini-key' }), () => { throw new Error('getaddrinfo ENOTFOUND groq.invalid'); });
    const r = await svc.transcribeAudioBuffer(clip, 'webm');
    A.eq(r.reason, 'groq: network: getaddrinfo ENOTFOUND groq.invalid', 'a Groq that could not be reached is named (was "gemini: cannot take webm audio")');
  }
  {
    // with the built-in engine there too: its own "cannot decode" note is appended as before, and Gemini's refusal adds nothing
    const calls = [];
    const svc = await service(calls, station({ groq: 'groq-key', gemini: 'gemini-key' }), refuse(429, 'slow down'), true);
    const r = await svc.transcribeAudioBuffer(clip, 'webm');
    A.eq(r.reason, 'groq: whisper-large-v3-turbo 429 — slow down; local engine cannot decode webm', 'Groq\'s reason is kept, with the local note it always carried');
  }
  {
    // what the mic shows: the route's degrade envelope carries the same reason
    const calls = [];
    const svc = await service(calls, station({ groq: 'groq-key', gemini: 'gemini-key' }), refuse(429, 'slow down'));
    const out = {};
    await svc.handleStt({ headers: { 'content-type': 'audio/webm' }, __body: clip }, { headersSent: false, writeHead(status) { out.status = status; this.headersSent = true; }, end(v) { out.body = JSON.parse(String(v || '{}')); } });
    A.eq([out.status, out.body.text, out.body.reason], [200, '', 'groq: whisper-large-v3-turbo 429 — slow down'], '/api/stt answers 200 with Groq\'s reason');
  }

  // ---- no leg asked a provider: the refusal made here is the reason, as before ----
  {
    const calls = [];
    const svc = await service(calls, station({ gemini: 'gemini-key' }), refuse(500, 'unused'));
    const r = await svc.transcribeAudioBuffer(clip, 'webm');
    A.eq([r.ok, r.reason], [false, 'gemini: cannot take webm audio'], 'only a Gemini key: its refusal is the reason');
    A.eq(calls, [], 'and nothing was sent anywhere');
  }
  {
    const calls = [];
    const svc = await service(calls, station({ gemini: 'gemini-key' }), refuse(500, 'unused'), true);
    const r = await svc.transcribeAudioBuffer(clip, 'webm');
    A.eq(r.reason, 'gemini: cannot take webm audio', 'a Gemini key and a local engine that cannot decode WebM: two refusals made here, the last one is the reason, as before');
    A.eq(calls, [], 'nothing was sent anywhere');
  }

  // ---- a clip Gemini does take is still sent to it, after the legs before it, and its own failure is the reason ----
  {
    const calls = [];
    const svc = await service(calls, station({ groq: 'groq-key', gemini: 'gemini-key' }), u => (/groq/.test(u) ? refuse(429, 'slow down') : refuse(503, 'busy'))());
    const r = await svc.transcribeAudioBuffer(Buffer.from('m4a-bytes'), 'm4a');
    A.eq(hosts(calls).slice(0, 2), ['groq.invalid', 'gemini.invalid'], 'Groq first, then Gemini: who is asked does not change');
    A.ok(/ → gemini 503 — busy$/.test(r.reason), 'Gemini asked its provider, so its failure is the reason: ' + r.reason);
  }

  for (const root of roots) { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { /* temp dir */ } }
  A.report('stt-refusal-keeps-reason');
})().catch(e => { console.error(e); process.exit(1); });
