/* sidecar/speech-hygiene.js — pure STT transcript hygiene, acoustic voice-energy check,
   and vocabulary-hint sanitization shared by local Whisper and cloud STT legs.
   Pure module: no I/O, no clock, no randomness. */
'use strict';

// Bracketed non-speech tokens Whisper emits on background audio.
const BRACKET_NOISE_RE = /\[(?:blank[ _]?audio|silence|music|applause|laughter|inaudible|noise|crosstalk|cough(?:ing)?|sigh(?:ing)?|typing|clicking)\]/gi;
const PAREN_ONLY_NOISE_RE = /^\((?:blank[ _]?audio|silence|music|applause|laughter|inaudible|noise|cough(?:ing)?|sigh(?:ing)?)\)$/i;

// Unmistakable YouTube/caption Whisper hallucinations that never occur as genuine standalone
// station commands even without an RMS reading.
const PHANTOM_BROADCAST_RE = /^(?:thanks?\s+for\s+watching(?:\s+and\s+don'?t\s+forget\s+to\s+subscribe)?|thank\s+you\s+(?:so\s+much\s+)?for\s+watching|please\s+(?:like\s+and\s+)?subscribe|like\s+and\s+subscribe|subscribe\s+to\s+(?:my|our|the)\s+channel|subtitles?\s+by\b.{0,80}|captions?\s+by\b.{0,80}|transcribed\s+by\b.{0,80}|amara\.org\b.{0,60}|mbc\s+news|продолжение\s+следует|sous-titres\b.{0,80})[.!?\s]*$/i;

// Short filler/phantom words Whisper frequently hallucinates ONLY on very quiet PCM frames. An answer (okay, thanks, bye) is not here: the
// loudness is that of the whole clip, silence around the word included, so a softly spoken one reads as quiet.
const QUIET_PHANTOM_RE = /^(?:you|thank\s+you|the\s+end|mm+|hmm+|uh+|um+|oh+|ah+)[.!?\s]*$/i;
const QUIET_RMS_CEILING = 0.008;

// Secret/token shapes that must never enter an outbound Whisper prompt hint.
const SECRET_HINT_RE = /\b(?:sk-[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9_-]{8,}|xai-[A-Za-z0-9_-]{8,}|ghp_[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{12,}|Bearer\s+\S+|[A-Fa-f0-9]{24,}|[A-Za-z0-9+/_-]{32,})\b/g;

// A repeat is noise only when a person would not say it. The model repeats the words it makes up out of noise ("you you you you"); a person
// repeats a word to be heard ("stop, stop, stop, stop!", "no no no no", "zero zero zero zero"), but not this many times. A stop always passes.
const LOOP_PHANTOM_RE = /^(?:you|thank you|the|and|uh+|um+|mm+|hmm+|oh+|ah+)$/;
const LOOP_STOP_RE = /^(?:stop|cancel|interrupt|wait|quiet|mute|hold on|never ?mind|(?:stop|wait|cancel|quiet) .+)$/;
const LOOP_MAX_SAID = 16;
const loopIsNoise = (unit, times) => LOOP_PHANTOM_RE.test(unit) || (times >= LOOP_MAX_SAID && !LOOP_STOP_RE.test(unit));

function isRepetitionLoop(text) {
  const words = text.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').trim().split(/\s+/).filter(Boolean);
  if (words.length < 4) return false;
  // Same single word repeated 4+ times ("you you you you")
  if (words.every(w => w === words[0])) return loopIsNoise(words[0], words.length);
  // Same 2-word phrase repeated 3+ times ("thank you thank you thank you")
  if (words.length >= 6 && words.length % 2 === 0) {
    const a = words[0], b = words[1];
    let paired = true;
    for (let i = 2; i < words.length; i += 2) {
      if (words[i] !== a || words[i + 1] !== b) { paired = false; break; }
    }
    if (paired) return loopIsNoise(a + ' ' + b, words.length / 2);
  }
  return false;
}

/* Clean a raw STT transcript. When `opts.rms` is a finite number (local PCM path), apply
   the quiet-room phantom filter as well. Never alters genuine short commands like "stop",
   "yes", "no", "approve", "deny". */
function cleanTranscript(raw, opts) {
  const o = opts || {};
  let text = String(raw == null ? '' : raw);
  text = text.replace(BRACKET_NOISE_RE, ' ').replace(/\s+/g, ' ').trim();
  if (!text) return '';
  if (PAREN_ONLY_NOISE_RE.test(text)) return '';
  if (!/[\p{L}\p{N}]/u.test(text)) return '';
  if (PHANTOM_BROADCAST_RE.test(text)) return '';
  if (isRepetitionLoop(text)) return '';
  if (typeof o.rms === 'number' && Number.isFinite(o.rms) && o.rms < QUIET_RMS_CEILING && QUIET_PHANTOM_RE.test(text)) {
    return '';
  }
  return text;
}

/* Acoustic gate for 16 kHz mono Float32 PCM before CPU Whisper decode: rejects digital silence
   and single-impulse pops/clicks (e.g. desk knock) that have < 40 ms of sustained voiced energy. */
function hasSustainedSpeechEnergy(samples, rate) {
  if (!samples || !samples.length) return false;
  const sr = Number(rate) > 0 ? Number(rate) : 16000;
  let totalEnergy = 0;
  for (let i = 0; i < samples.length; i++) totalEnergy += samples[i] * samples[i];
  const rms = Math.sqrt(totalEnergy / samples.length);
  if (rms < 0.0025) return false;
  const win = Math.max(1, Math.round(sr * 0.02));   // 20 ms window
  if (samples.length < win * 2) return true;        // very short explicit clip: trust overall RMS
  let voicedWindows = 0;
  for (let i = 0; i + win <= samples.length; i += win) {
    let e = 0;
    for (let j = i; j < i + win; j++) e += samples[j] * samples[j];
    if (Math.sqrt(e / win) >= 0.003) {
      voicedWindows++;
      if (voicedWindows >= 2) return true;          // >= 40 ms of voiced energy
    }
  }
  return false;
}

/* Sanitize a caller-supplied vocabulary hint for Whisper's `prompt` field: single line,
   stripped of URLs/secrets/control chars, deduplicated, capped at 220 chars. */
function sanitizeHint(raw) {
  let s = String(raw == null ? '' : raw);
  if (!s.trim()) return '';
  s = s.replace(/[\u0000-\u001f\u007f]/g, ' ');
  s = s.replace(/https?:\/\/\S+/gi, ' ');
  s = s.replace(SECRET_HINT_RE, ' ');
  const seen = new Set();
  const terms = [];
  for (const part of s.split(/[,;\n]+/)) {
    const clean = part.replace(/\s+/g, ' ').trim().slice(0, 48);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    terms.push(clean);
  }
  return terms.join(', ').slice(0, 220).trim();
}

module.exports = {
  cleanTranscript,
  hasSustainedSpeechEnergy,
  sanitizeHint,
  isRepetitionLoop,
  QUIET_RMS_CEILING
};
