/* sidecar/engine-credential.js — the station's OWN copy of a provider key saved in a browser page, and the ONE
   sentence every unattended surface says when the station has no credential to run on (#89).

   THE GAP: in the browser/source build (npm start + a browser on :8787 — every Linux install) the page keeps the
   BYOK key in localStorage and sends it inside each interactive /api/run body, so chat works. Everything that runs
   with no page attached — a scheduled routine, Run Now, the night shift, the quest refresh, a line hop, a phone
   task — resolves its key on the station (index.js providerRuntimeKey), which only ever knew the operator's env vars
   and the desktop shell's keychain push. So routines answered "no usable credential" while chat worked.

   THE FIX: the page hands the station a copy when the Commander saves or removes a key (and once per page boot for
   keys it already holds) — POST /api/providers/engine-key, gated like every other /api/* mutation. This module is
   the store behind that route: one record per provider { key, keyPool, baseUrl, rev }, kept in
   WORKSPACES/.secrets/provider-keys.json (the protected sibling of the fs jail that pre-update backups skip).

     makeEngineKeys({ load, persist, verify?, newRev? }) -> store
       load()            -> the parsed file, or undefined (absent/unreadable/corrupt = nothing saved)
       persist(envelope) -> bool  ok ONLY when a read-back proved the write reached disk
       verify(envelope)  -> bool  whether the files on disk hold exactly this envelope (an unchanged push re-checks
                                  it, so a file deleted behind the station's back is rewritten, not reported saved)
       store.get(id)            -> { key, keyPool, baseUrl } | null
       store.revOf(id)          -> the record's revision ('' = the station holds nothing for this provider)
       store.put(id, input, o)  -> { ok, changed, applied, stale?, removing?, held?, invalid?, error? }
                                   input = the page's FULL config for that provider; all-empty is REMOVE.
                                   Memory changes ONLY after persist() proved the write: what the station runs on is
                                   always exactly what survives a restart, and a failed save (or a failed REMOVE —
                                   `removing` says which; `held` says the station still holds a copy it will keep
                                   using) leaves the old state in place and on disk.
                                   o.boot + o.ifRev: a page BOOT re-hand-over. It applies only when the station holds
                                   nothing for that provider, or still holds the revision this page itself last saw
                                   (ifRev) — so an older origin's localStorage (localhost vs 127.0.0.1 are separate
                                   stores) can never put back a key the Commander rotated or removed in another page.
                                   An explicit save / REMOVE (no o.boot) is last-write-wins, in the order they were MADE: o.order
                                   { by, n } is one browser store's own count of its changes. An older one that arrives after a
                                   newer one of the same store is `superseded`, never written; and a boot hand-over from the store
                                   that made the change held here applies too: what its closing page could not send is made good.
       store.secretValues()     -> every saved key (the known-value redaction source)
     credentialError(o)  -> the ONE refusal sentence (o = { id, label, kind, env, baseUrlEnv, what, keylessUrl, gone, unreadable, tool })
     unpairedExits(o)    -> the two ways out of kind 'unpaired' (o = { baseUrlEnv }), for a surface that words its own refusal
     UNATTENDED_REMEDY   -> its provider-less remedy clause (the night-shift report reuses it verbatim)

   A REMOVE leaves a tombstone { rev, removed: true } (no key): it is what lets a later boot hand-over from a page that
   still holds the removed key see that the Commander's newer choice was "none".

   Precedence (credential-store.js): an explicit per-run key > the desktop keychain push / an operator env var
   (OPENROUTER_API_KEY …) > this page copy. A deployment that set an env var keeps it; the page copy only fills a gap, and
   that gap includes a provider that needs a base URL when the higher key has none: the page's whole pair then runs (S7).
   The page copy's endpoint and backup keys ride only with the page copy's own key (never with an env key or another
   page's per-run key). Scope: the page copy is the station's key for that provider, exactly as the desktop keychain
   push is — so besides unattended runs it also serves the station-held-key features (cross-provider dispatch workers,
   the image tools' station OpenAI key, the /v1 OpenAI-compatible ingress, overseer reviews, the provider doctor).
   Pure — no clock, no fs; the host injects both. */
'use strict';

const WHERE = 'SETTINGS → AI & MODELS';
const ENV_HOME = 'the environment that starts StarNet';
const UNATTENDED_REMEDY = 'connect or re-save a provider key under ' + WHERE + ' (or set its API key variable in ' + ENV_HOME + ') and pick a model';
const FILE_VERSION = 1;
const MAX_KEY = 4096, MAX_POOL = 8, MAX_URL = 2048;
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,40}$/;
const REV_RE = /^[a-z0-9]{1,32}$/;
const orderOf = o => o && typeof o === 'object' && REV_RE.test(String(o.by || '')) && Number.isSafeInteger(o.n) && o.n >= 0 ? { by: String(o.by), n: o.n } : null;
// one record, its fields always in this order: the check of the files compares them as text
function recordOf(content, rev, order) {
  const o = order ? { rev, order } : { rev };
  if (!content || content.removed) return Object.assign(o, { removed: true });
  const out = {};
  for (const k of ['key', 'keyPool', 'baseUrl']) if (content[k]) out[k] = content[k];
  return Object.assign(out, o);
}

// no provider key contains whitespace: strip a wrap / zero-width char from the middle too (same as cleanProviderKey)
function cleanKey(v) { return String(v == null ? '' : v).replace(/[\s​-‍⁠﻿]+/g, ''); }

/* wake-key-guard (macOS 0.15.3): A KEY NO HTTP HEADER CAN CARRY. A header value is a ByteString, so a character above U+00FF
   (a typographic ’ — “ a document or chat app put in place of the one the provider printed) made undici throw "Cannot convert
   argument to a ByteString…", and that raw sentence was all the Commander saw. Such a key is refused BEFORE any call, naming
   the character and its 1-based position in the cleaned key (whitespace and zero-width characters are cleaned first, #62).
   Never stripped or replaced: a changed character is a different key. Latin-1 (U+0000-U+00FF) rides a header and stays
   accepted. '' = nothing to refuse. The page (harness.js keyCharProblem) and the desktop store (main.rs key_char_refusal) say
   the same words. */
function keyCharProblem(v) {
  const chars = Array.from(cleanKey(v));
  for (let i = 0; i < chars.length; i++) {
    const cp = chars[i].codePointAt(0);
    if (cp > 0xff) {
      return 'This key contains ' + chars[i] + ' (U+' + cp.toString(16).toUpperCase().padStart(4, '0') + ') at position ' + (i + 1)
        + ' — re-copy it from your provider (a document or chat app may have changed a character).';
    }
  }
  return '';
}

/* normalizeInput(input) -> { ok, record|null, error } — the page's config for one provider, cleaned. */
// opts.stored: a record read back from the station's own file. It loads exactly as it did before wake-key-guard: the
// character refusal is for a NEW key only, so a key saved by an older build is never silently dropped (with its base URL)
// on load; its calls keep saying what they said, and the next save of that provider is refused by name.
function normalizeInput(input, opts) {
  const o = (input && typeof input === 'object') ? input : {};
  const fresh = !(opts && opts.stored);
  const key = cleanKey(o.key);
  if (key.length > MAX_KEY) return { ok: false, error: 'that key is too long to be a provider key' };
  if (fresh && keyCharProblem(key)) return { ok: false, error: keyCharProblem(key) };
  const pool = [];
  for (const raw of (Array.isArray(o.keyPool) ? o.keyPool : [])) {
    const k = cleanKey(raw);
    if (!k || pool.indexOf(k) >= 0) continue;
    if (k.length > MAX_KEY) return { ok: false, error: 'a spare key is too long to be a provider key' };
    if (fresh && keyCharProblem(k)) return { ok: false, error: 'A spare key: ' + keyCharProblem(k) };
    pool.push(k);
    if (pool.length >= MAX_POOL) break;
  }
  const baseUrl = String(o.baseUrl == null ? '' : o.baseUrl).trim();
  if (baseUrl) {
    let u = null; try { u = new URL(baseUrl); } catch (_) { u = null; }
    if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:') || baseUrl.length > MAX_URL) return { ok: false, error: 'the base URL must be an http(s) address' };
    // a credential belongs in the key field: a user:token@ URL would be stored, and answered back as an endpoint
    if (u.username || u.password) return { ok: false, error: 'the base URL must not carry a user name or password — put the key in the key field' };
  }
  if (!key && !pool.length && !baseUrl) return { ok: true, record: null };
  const record = {};
  if (key) record.key = key;
  if (pool.length) record.keyPool = pool;
  if (baseUrl) record.baseUrl = baseUrl;
  return { ok: true, record };
}

// read the file shape back, keeping only well-formed provider records (a hand-edited or torn entry never loads as a
// key). A record written before revisions existed loads as rev '0', which no page holds.
function readProviders(raw) {
  const out = Object.create(null);
  const src = raw && typeof raw === 'object' && raw.providers && typeof raw.providers === 'object' && !Array.isArray(raw.providers) ? raw.providers : {};
  for (const id of Object.keys(src)) {
    const s = src[id];
    if (!ID_RE.test(id) || !s || typeof s !== 'object' || Array.isArray(s)) continue;
    const n = normalizeInput(s, { stored: true });
    if (!n.ok) continue;
    const rev = REV_RE.test(String(s.rev || '')) ? String(s.rev) : '0';
    if (n.record || s.removed === true) out[id] = recordOf(n.record, rev, orderOf(s.order));
  }
  return out;
}
function toEnvelope(map) {
  const providers = {};
  for (const id of Object.keys(map).sort()) providers[id] = map[id];
  return { version: FILE_VERSION, providers };
}
// what a record means, revision aside: 'none' (never saved) / 'removed' (a tombstone) / the config itself
function contentOf(rec) {
  if (!rec) return 'none';
  if (rec.removed) return 'removed';
  return JSON.stringify({ key: rec.key || '', keyPool: rec.keyPool || [], baseUrl: rec.baseUrl || '' });
}

function makeEngineKeys(deps) {
  const d = deps || {};
  const newRev = typeof d.newRev === 'function' ? d.newRev : () => require('crypto').randomBytes(6).toString('hex');
  let map = Object.create(null);
  try { map = readProviders(typeof d.load === 'function' ? d.load() : undefined); } catch (_) { map = Object.create(null); }
  function get(id) {
    const r = map[String(id || '')];
    if (!r || r.removed) return null;
    const out = {};
    if (r.key) out.key = r.key;
    if (r.keyPool) out.keyPool = r.keyPool.slice();
    if (r.baseUrl) out.baseUrl = r.baseUrl;
    return out;
  }
  function revOf(id) { const r = map[String(id || '')]; return r ? r.rev : ''; }
  function persistProven(envelope) {
    try { return typeof d.persist === 'function' && d.persist(envelope) === true; } catch (_) { return false; }
  }
  // an unchanged push still proves the disk: a file deleted or torn behind the station's back is rewritten here
  // instead of being answered "saved" while a restart would lose it
  function onDisk() {
    const env = toEnvelope(map);
    let held = false;
    try {
      held = typeof d.verify === 'function' ? d.verify(env) === true
        : JSON.stringify(toEnvelope(readProviders(typeof d.load === 'function' ? d.load() : undefined))) === JSON.stringify(env);
    } catch (_) { held = false; }
    return held || persistProven(env);
  }
  function put(id, input, opts) {
    id = String(id || '');
    if (!ID_RE.test(id)) return { ok: false, invalid: true, error: 'unknown provider' };
    const n = normalizeInput(input);
    if (!n.ok) return { ok: false, invalid: true, error: n.error };
    const o = opts || {};
    const cur = map[id] || null;
    const order = orderOf(o.order), last = order && cur && cur.order && cur.order.by === order.by ? cur.order.n : -1;   // -1: the change held here is not this store's
    if (order && order.n < last) return { ok: true, changed: false, applied: false, superseded: true, n: last };
    // a boot hand-over never overwrites a change made since this page last saw the station's copy
    if (o.boot && cur && last < 0 && cur.rev !== String(o.ifRev || '')) return { ok: true, changed: false, applied: false, stale: true };
    const want = n.record || { removed: true };
    if (contentOf(want) === contentOf(cur)) {
      if (order && !o.boot) map[id] = recordOf(cur, cur.rev, order);
      return onDisk() ? { ok: true, changed: false, applied: true } : { ok: false, changed: false, applied: false, removing: !n.record, held: !!(cur && !cur.removed), error: 'persist' };
    }
    const next = Object.create(null);
    for (const k of Object.keys(map)) if (k !== id) next[k] = map[k];
    next[id] = recordOf(n.record, newRev(), order);
    if (!persistProven(toEnvelope(next))) {
      // a half-landed write (main replaced, .bak not) would make the next boot load what this answer says was NOT
      // adopted: put the files back to what the station runs on (best effort — the route reports the failure either way)
      persistProven(toEnvelope(map));
      return { ok: false, changed: false, applied: false, removing: !n.record, held: !!(cur && !cur.removed), error: 'persist' };
    }
    map = next;
    return { ok: true, changed: true, applied: true };
  }
  function secretValues() {
    const out = [];
    for (const id of Object.keys(map)) { const r = map[id]; if (r.key) out.push(r.key); for (const k of (r.keyPool || [])) out.push(k); }
    return out;
  }
  return { get, revOf, put, secretValues };
}

/* credentialError({ id, label, kind, env, baseUrlEnv, what, keylessUrl, gone, unreadable, tool }) — why this unattended run cannot start, and the two
   real ways out: the page (which now hands the station its copy on save) or the operator's environment. `kind` is the
   provider's credential shape: key | baseUrl | codex | oauth | starnet | other — or 'removed' (credential-store lane S3,
   decision 7): a run in flight whose key was removed or replaced on this station stops before its next model call, and
   says so; running it again uses the key the station holds now. With `tool` (review r1), the key is a tool's (web_search's
   paid rung, the STUDIO image route): that one call is refused and the run goes on — or 'unpaired' (S7, decision 5): an environment key
   (`env`, the variable it is in) for a provider that needs a base URL, with no endpoint to go with it. "No base URL is
   saved" would be false beside a URL saved in the page without a key (`keylessUrl`), and that URL is not its to use: a
   key saved in the page is the only one that goes there, so each form names both exits — or 'channel-key' (S8, decision 3):
   a bot that was given a key of its own, which this station no longer holds. It is never moved onto the station's key, because
   that is another account to spend: its own key on a desktop app lasted for the session (the OS keychain has no slot for it),
   or `gone`: its entry in .secrets/ is not there. Reconnecting is the exit either way. `unreadable` (review r1): the file it
   lives in cannot be read just now (an antivirus scan or a backup agent holding it open), which says nothing about the key: it is
   read again with the next message, and the exits are freeing the file or reconnecting. */
function unpairedExits(o) {
  return (o && o.baseUrlEnv ? 'set ' + o.baseUrlEnv + ', or ' : '') + 'save the key next to the URL under ' + WHERE;
}
function credentialError(o) {
  o = o || {};
  const label = String(o.label || o.id || 'this provider');
  const what = String(o.what || 'this schedule');
  switch (o.kind) {
    case 'codex': return 'ChatGPT is not signed in on this station, so ' + what + ' can\'t run — sign in under ' + WHERE;
    case 'oauth': return label + ' is not signed in on this station, so ' + what + ' can\'t run — sign in under ' + WHERE;
    case 'starnet': return 'this station is not linked to a StarNet account, so ' + what + ' can\'t run on credits — link it under ' + WHERE + ' → STARNET CREDITS';
    case 'baseUrl': return 'no ' + label + ' base URL is saved on this station for ' + what + ' — set it under ' + WHERE +
      (o.baseUrlEnv ? ', or set ' + o.baseUrlEnv + ' in ' + ENV_HOME : '');
    case 'key': return 'no ' + label + ' API key is saved on this station for ' + what + ' — connect or re-save it under ' + WHERE +
      (o.env ? ', or set ' + o.env + ' in ' + ENV_HOME : '');
    case 'removed': return 'the ' + label + ' key ' + what + (o.tool ? ' started with was removed or replaced on this station, so ' + o.tool + ' did not send it — '
      : ' started on was removed or replaced on this station, so it stopped before its next model call — ') +
      'run it again to use the key the station holds now, or add one under ' + WHERE + (o.env ? ', or set ' + o.env + ' in ' + ENV_HOME : '');
    case 'channel-key': return o.unreadable
      ? 'this bot\'s own ' + label + ' key could not be read on this station just now (.secrets/channel-credentials.json is locked or unreadable) — it is read again with the next message; if that keeps failing, close whatever holds the file open, or reconnect the bot with its key'
      : 'this bot\'s own ' + label + ' key ' + (o.gone ? 'is no longer saved on this station' : 'was kept for that session only') +
      ' — reconnect it with its key, or with none to use the station\'s';
    case 'unpaired': {
      const head = (o.env || 'a ' + label + ' key') + ' is set in ' + ENV_HOME + ', but no ' + label + ' base URL goes with it';
      if (!o.keylessUrl) return head + ': ' + unpairedExits(o);
      return head + ': the URL saved under ' + WHERE + ' was saved without a key, and an environment key is never sent to a URL saved in the page. ' +
        'Save the key next to that URL in Settings' + (o.baseUrlEnv ? ', or set ' + o.baseUrlEnv : '') + '.';
    }
    default: return label + ' is not set up on this station for ' + what + ' — set it up under ' + WHERE;
  }
}

module.exports = { makeEngineKeys, credentialError, unpairedExits, normalizeInput, cleanKey, keyCharProblem, UNATTENDED_REMEDY, WHERE, FILE_VERSION };
