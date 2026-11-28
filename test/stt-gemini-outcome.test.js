/* node test/stt-gemini-outcome.test.js — a Gemini answer that is not a transcript is never passed on as one.

   The 0.15.5 candidate added a Gemini leg to the transcription ladder: inline audio through generateContent. Gemini
   answers HTTP 200 when it BLOCKS the audio (no candidate and a promptFeedback.blockReason, or a candidate ended for
   SAFETY and the like) and when it STOPS AT ITS OUTPUT LIMIT (finishReason MAX_TOKENS, with the words so far). The leg
   read every 200 as a transcript: a blocked voice note came back from /api/stt as HTTP 200 with empty text and no
   reason (a mic that heard nothing), and a cut-off one came back as the whole transcript.
   The rule: only a candidate that finished (STOP), or names no finish reason, is a transcript; with no words it is a
   clip with no speech. A block or a cut-off answer FAILS that model's attempt with Gemini's own reason, like any other
   failure of the leg: the next model is asked, and when none answers the reason and the typed outcome say what Gemini did.
   Which providers are asked, and in what order, does not change.

   Also here: an MP3 under its registered name. A clip labelled audio/mpeg reaches the ladder as 'mpeg', which the leg
   refused unsent ("gemini: cannot take mpeg audio") although it transcribes the same bytes as audio/mp3. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { makeMediaService } = require('../sidecar/media-service.js');
const { stationConsumers } = require('./helpers/credential-store-sandbox.js');

const roots = [];
// answer(url, init, n): the fake provider's reply to the n-th request (0-based)
async function service(calls, keys, answer) {
  const workspaces = await fsp.mkdtemp(path.join(os.tmpdir(), 'starnet-sttgemini-'));
  roots.push(workspaces);
  return makeMediaService({
    workspaces, fs, fsp,
    fetch: async (url, init) => { calls.push({ url: String(url), body: init && init.body }); return answer(String(url), init, calls.length - 1); },
    edgetts: { enabled: () => false, resolveVoice: () => 'v', synth: async () => Buffer.alloc(0) },
    localVoice: { status: () => ({ available: false }), defaultVoice: () => 'v', edgeVoiceFor: () => 'v', transcribe: async () => 'local words' },
    nativeStt: { status: () => ({ available: false }) },
    readBody: async () => '{}',
    readBodyBuffer: async req => req.__body,
    ...stationConsumers({ keys, baseUrls: { groq: 'https://groq.invalid/v1', gemini: 'https://gemini.invalid/v1beta' } }).media,
    normalizeProviderId: v => String(v || '').trim().toLowerCase(),
    env: () => '', processEnv: {}, redact: String, logger: { error() {}, warn() {}, log() {} },
    now: () => 1784000000000
  });
}
const ok = body => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => body, text: async () => JSON.stringify(body) });
const said = (text, finishReason) => ({ candidates: [Object.assign({ content: { role: 'model', parts: [{ text }] } }, finishReason === undefined ? {} : { finishReason })] });
const GEMINI = { gemini: 'gemini-key' };
const MODELS = ['gemini-3.1-flash-lite-preview', 'gemini-2.5-flash'];   // the leg's models, in the order it asks them
const asked = calls => calls.map(c => { const u = new URL(c.url); return u.host + ' ' + decodeURIComponent(u.pathname.split('/models/')[1] || u.pathname); });
const both = MODELS.map(m => 'gemini.invalid ' + m + ':generateContent');
const clip = Buffer.from('mp3-bytes');
async function route(svc, type) {
  const out = {};
  await svc.handleStt({ headers: { 'content-type': type || 'audio/mp3' }, __body: clip }, { headersSent: false, writeHead(status) { out.status = status; this.headersSent = true; }, end(v) { out.body = JSON.parse(String(v || '{}')); } });
  return out;
}

(async () => {
  // ---- a block is a failed leg that carries Gemini's reason, never a transcript of nothing ----
  for (const [name, body, says] of [
    ['a blocked prompt (no candidate, promptFeedback.blockReason)', { promptFeedback: { blockReason: 'PROHIBITED_CONTENT' }, usageMetadata: { promptTokenCount: 30 } }, 'blocked the audio (PROHIBITED_CONTENT)'],
    ['a blocked prompt with Gemini\'s sentence', { promptFeedback: { blockReason: 'OTHER', blockReasonMessage: 'The audio could not be processed.' } }, 'blocked the audio (OTHER): The audio could not be processed.'],
    ['an empty candidate list beside a block reason', { candidates: [], promptFeedback: { blockReason: 'SAFETY' } }, 'blocked the audio (SAFETY)'],
    ['a candidate ended for SAFETY, no words', { candidates: [{ finishReason: 'SAFETY', safetyRatings: [{ category: 'HARM_CATEGORY_HARASSMENT', probability: 'HIGH', blocked: true }] }] }, 'blocked the audio (SAFETY)'],
    ['a candidate ended for RECITATION part way through', said('the quick brown', 'RECITATION'), 'blocked the audio (RECITATION)'],
    ['a candidate ended for PROHIBITED_CONTENT', { candidates: [{ finishReason: 'PROHIBITED_CONTENT' }] }, 'blocked the audio (PROHIBITED_CONTENT)']
  ]) {
    const calls = [];
    const svc = await service(calls, GEMINI, () => ok(body));
    const r = await svc.transcribeAudioBuffer(clip, 'mp3');
    A.eq([r.ok, r.text], [false, undefined], name + ': no transcription, and no words passed on (got ' + JSON.stringify(r.text) + ')');
    A.eq(r.reason, MODELS[1] + ' → gemini ' + says, name + ': the reason is what Gemini did, in its own word');
    A.eq(r.outcome && [r.outcome.engine, r.outcome.code, r.outcome.terminal], ['gemini', 'refused', true], name + ': the typed outcome is Gemini\'s refusal, not worth asking again');
    A.eq(r.outcome && r.outcome.legs.map(l => [l.engine, l.code, l.detail]), MODELS.map(m => ['gemini', 'refused', m + ' → gemini ' + says]), name + ': one failed leg per model asked, each with the reason');
    A.eq(asked(calls), both, name + ': each of the leg\'s models was asked once, in order, like any failed attempt');
  }

  // ---- an answer cut off at the output limit is never the transcript ----
  {
    const calls = [];
    const svc = await service(calls, GEMINI, () => ok(said('the quick brown fox jumps over the', 'MAX_TOKENS')));
    const r = await svc.transcribeAudioBuffer(clip, 'mp3');
    A.eq([r.ok, r.text], [false, undefined], 'an answer that stopped at the output limit: no transcription, the partial sentence is not passed on');
    A.eq(r.reason, MODELS[1] + ' → gemini cut the transcript off at its output limit (MAX_TOKENS)', 'the reason says the transcript was cut off');
    A.eq(r.outcome && [r.outcome.engine, r.outcome.code, r.outcome.terminal], ['gemini', 'bad_response', true], 'typed as an answer that cannot be used');
    A.eq(asked(calls), both, 'both models were asked');
    const out = await route(svc);
    A.eq([out.status, out.body.text, out.body.reason], [200, '', MODELS[1] + ' → gemini cut the transcript off at its output limit (MAX_TOKENS)'], '/api/stt: 200, no words, and the reason (was the partial sentence as the transcript)');
    A.ok(!JSON.stringify(out.body).includes('quick brown'), '/api/stt: the partial words are nowhere in the answer');
  }
  {
    // the first model is cut off, the next one hears it whole: the leg goes on as after any failed attempt
    const calls = [];
    const svc = await service(calls, GEMINI, (u, init, n) => ok(n === 0 ? said('the quick brown fox jumps over the', 'MAX_TOKENS') : said('the quick brown fox jumps over the lazy dog', 'STOP')));
    const r = await svc.transcribeAudioBuffer(clip, 'mp3');
    A.eq([r.ok, r.text], [true, 'the quick brown fox jumps over the lazy dog'], 'a cut-off first model: the next model\'s whole transcript is the answer');
    A.eq(asked(calls), both, 'asked in order');
  }
  {
    // the first model blocks, the next one answers
    const calls = [];
    const svc = await service(calls, GEMINI, (u, init, n) => ok(n === 0 ? { promptFeedback: { blockReason: 'SAFETY' } } : said('hello there', 'STOP')));
    const r = await svc.transcribeAudioBuffer(clip, 'mp3');
    A.eq([r.ok, r.text], [true, 'hello there'], 'a block from the first model: the next model\'s transcript is the answer');
  }

  // ---- an answer with no candidate and no reason, or a finish Gemini names for another cause ----
  {
    const calls = [];
    const svc = await service(calls, GEMINI, () => ok({ usageMetadata: { promptTokenCount: 30 } }));
    const r = await svc.transcribeAudioBuffer(clip, 'mp3');
    A.eq([r.ok, r.reason, r.outcome && r.outcome.code], [false, MODELS[1] + ' → gemini returned no transcript', 'bad_response'], 'no candidate and no block reason: a failed leg that says so, never "heard nothing"');
  }
  {
    const calls = [];
    const svc = await service(calls, GEMINI, () => ok(said('partial words', 'OTHER')));
    const r = await svc.transcribeAudioBuffer(clip, 'mp3');
    A.eq([r.ok, r.reason, r.outcome && r.outcome.code], [false, MODELS[1] + ' → gemini ended without a transcript (OTHER)', 'refused'], 'a finish Gemini names for another cause is named, and its words are not passed on');
  }

  // ---- what /api/stt answers for a block: 200 with the reason and the typed outcome, never silent ----
  {
    const calls = [];
    const svc = await service(calls, GEMINI, () => ok({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } }));
    const out = await route(svc);
    A.eq([out.status, out.body.text, out.body.reason], [200, '', MODELS[1] + ' → gemini blocked the audio (PROHIBITED_CONTENT)'], '/api/stt: a block answers 200 with Gemini\'s reason (was 200, empty text and no reason)');
    A.eq(out.body.outcome && [out.body.outcome.ok, out.body.outcome.engine, out.body.outcome.code], [false, 'gemini', 'refused'], '/api/stt: and the typed outcome');
  }

  // ---- who is asked, and in what order, does not change ----
  {
    const calls = [];
    const svc = await service(calls, { groq: 'groq-key', gemini: 'gemini-key' }, u => (/groq/.test(u) ? { ok: false, status: 429, text: async () => 'slow down' } : ok({ promptFeedback: { blockReason: 'SAFETY' } })));
    const r = await svc.transcribeAudioBuffer(clip, 'mp3');
    A.eq(asked(calls).map(a => a.split(' ')[0]), ['groq.invalid', 'gemini.invalid', 'gemini.invalid'], 'Groq first, then Gemini: the providers and their order are unchanged (a blocked model is followed by the leg\'s next one)');
    A.eq(r.reason, MODELS[1] + ' → gemini blocked the audio (SAFETY)', 'the last leg that asked its provider is the reason, as it always was');
    A.eq(r.outcome && r.outcome.legs.map(l => [l.engine, l.code]), [['groq', 'rate_limited'], ['gemini', 'refused'], ['gemini', 'refused']], 'and every leg is listed');
  }

  // ---- a transcript is still a transcript ----
  for (const [name, body, text] of [
    ['a finished candidate (STOP)', said('the quick brown fox', 'STOP'), 'the quick brown fox'],
    ['a candidate that names no finish reason (a gateway, an older fixture)', said('the quick brown fox'), 'the quick brown fox'],
    ['FINISH_REASON_UNSPECIFIED', said('the quick brown fox', 'FINISH_REASON_UNSPECIFIED'), 'the quick brown fox'],
    ['a finished candidate with no words: a clip with no speech', { candidates: [{ content: { role: 'model' }, finishReason: 'STOP' }] }, ''],
    ['a finished candidate with an empty part', said('', 'STOP'), ''],
    ['thought parts are still left out', { candidates: [{ content: { parts: [{ text: 'thinking about it', thought: true }, { text: ' hello ' }] }, finishReason: 'STOP' }] }, 'hello']
  ]) {
    const calls = [];
    const svc = await service(calls, GEMINI, () => ok(body));
    const r = await svc.transcribeAudioBuffer(clip, 'mp3');
    A.eq([r.ok, r.text], [true, text], name + ': heard, as before');
    A.eq(asked(calls), [both[0]], name + ': in one request');
    const out = await route(svc);
    A.eq([out.status, out.body, 'reason' in out.body], [200, { text }, false], name + ': /api/stt answers the words and no reason');
  }

  // ---- an MP3 under its registered name: audio/mpeg is MP3 to the Gemini leg (0.15.5 audit) ----
  // A raw MP3 labelled audio/mpeg reaches the ladder as 'mpeg'. The Gemini leg knew only 'mp3': it refused the clip
  // here, sent nothing, and /api/stt said "gemini: cannot take mpeg audio" for bytes it transcribes as audio/mp3.
  const heard = () => ok(said('the quick brown fox', 'STOP'));
  const inline = call => JSON.parse(call.body).contents[0].parts[0].inline_data;
  {
    const calls = [];
    const svc = await service(calls, GEMINI, heard);
    const r = await svc.transcribeAudioBuffer(clip, 'mpeg');
    A.eq([r.ok, r.text], [true, 'the quick brown fox'], 'an mpeg clip is transcribed by Gemini (was "gemini: cannot take mpeg audio"; got ' + JSON.stringify(r.reason) + ')');
    A.eq(asked(calls), [both[0]], 'it is sent to Gemini, once');
    A.eq(calls.length && inline(calls[0]), { mime_type: 'audio/mp3', data: clip.toString('base64') }, 'as audio/mp3, with the clip\'s own bytes');
  }
  {
    // the route: the same bytes under audio/mp3, audio/mpeg, audio/x-mpeg and a JSON body naming mpeg send the same request
    const sent = {};
    for (const [label, req] of [
      ['audio/mp3', { headers: { 'content-type': 'audio/mp3' }, __body: clip }],
      ['audio/mpeg', { headers: { 'content-type': 'audio/mpeg' }, __body: clip }],
      ['audio/x-mpeg', { headers: { 'content-type': 'audio/x-mpeg' }, __body: clip }],
      ['a JSON body with format "mpeg"', { headers: { 'content-type': 'application/json' }, __body: Buffer.from(JSON.stringify({ audio: clip.toString('base64'), format: 'mpeg' })) }]
    ]) {
      const calls = [];
      const svc = await service(calls, GEMINI, heard);
      const out = {};
      await svc.handleStt(req, { headersSent: false, writeHead(status) { out.status = status; this.headersSent = true; }, end(v) { out.body = JSON.parse(String(v || '{}')); } });
      A.eq([out.status, out.body], [200, { text: 'the quick brown fox' }], '/api/stt, ' + label + ': the words, and no reason (got ' + JSON.stringify(out.body) + ')');
      sent[label] = calls.map(c => c.url + ' ' + c.body);
      A.eq(sent[label].length, 1, '/api/stt, ' + label + ': one request to Gemini');
      A.eq(sent[label], sent['audio/mp3'], '/api/stt, ' + label + ': the very request an audio/mp3 label sends');
    }
  }
  {
    // the legs before Gemini are asked first, as before, and a format Gemini does not take is still refused unsent
    const calls = [];
    const svc = await service(calls, { groq: 'groq-key', gemini: 'gemini-key' }, u => (/groq/.test(u) ? { ok: false, status: 429, text: async () => 'slow down' } : heard()));
    const r = await svc.transcribeAudioBuffer(clip, 'mpeg');
    A.eq([r.ok, asked(calls).map(a => a.split(' ')[0])], [true, ['groq.invalid', 'gemini.invalid']], 'mpeg beside a Groq key: Groq first, then Gemini');
    const none = [];
    const only = await service(none, GEMINI, heard);
    const w = await only.transcribeAudioBuffer(Buffer.from('webm-bytes'), 'webm');
    A.eq([w.ok, w.reason, none.length], [false, 'gemini: cannot take webm audio', 0], 'a WebM clip is still refused here, with nothing sent');
  }

  for (const root of roots) { try { fs.rmSync(root, { recursive: true, force: true }); } catch (_) { /* temp dir */ } }
  A.report('stt-gemini-outcome');
})().catch(e => { console.error(e); process.exit(1); });
