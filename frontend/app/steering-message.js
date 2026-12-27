/* Lossless mid-run message transport. One line in the token stream; original text and file refs inside. */
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.SteeringMessage = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const PREFIX = '@starnet-message-v1:';
  const MAX_TEXT = 100000;
  function normalize(value) {
    if (!value || typeof value !== 'object' || typeof value.text !== 'string' || value.text.length > MAX_TEXT) return null;
    const attachments = Array.isArray(value.attachments) ? value.attachments : [];
    if (attachments.length > 16) return null;
    const refs = [];
    for (const a of attachments) {
      if (!a || typeof a.path !== 'string' || !a.path || a.path.length > 4096) return null;
      const ref = {};
      for (const k of ['id', 'name', 'path', 'mediaType', 'kind']) if (typeof a[k] === 'string') ref[k] = a[k].slice(0, k === 'path' ? 4096 : 512);
      refs.push(ref);
    }
    if (!value.text.trim() && !refs.length) return null;
    const id = typeof value.id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(value.id) ? value.id : '';
    return { text: value.text, attachments: refs, ...(id ? { id } : {}) };
  }
  function encode(value) { const m = normalize(value); return m ? PREFIX + JSON.stringify(m) : ''; }
  function decode(wire) {
    if (typeof wire !== 'string' || !wire.startsWith(PREFIX)) return null;
    try { return normalize(JSON.parse(wire.slice(PREFIX.length))); } catch (_) { return null; }
  }
  function sameWire(a, b) {
    if (a === b) return true;
    const left = decode(a), right = decode(b);
    return !!(left && right && left.id && left.id === right.id);
  }
  function containsWire(content, wire) {
    const notes = String(content || '').matchAll(/(?:^|\n)\[steering\] ([^\n]*)/g);
    for (const match of notes) if (sameWire(match[1], wire)) return true;
    return false;
  }
  /* THE STATION WRITES ON THIS WIRE TOO, and what it says is never the person's note: a background process that ended while the
     agent worked ('[harness] …', sidecar/shellbg.js), and, in chats saved by 0.16 and before, how many notes a run ended without
     reading (it rides beside the reply now: agent.token's notice). stationLine -> its words, '' for a note of the person's. */
  const line = wire => String(wire == null ? '' : wire).replace(/^\[steering\] /, '');
  const unread = wire => /^\d+ steering notes? arrived as this run was ending and (?:was|were) NOT applied\b/.test(line(wire));
  const stationLine = wire => unread(wire) ? line(wire) : /^\[harness\] /.test(line(wire)) ? line(wire).slice(10) : '';
  // what is left of that count once `mine` of the notes are answered for by the page that sent them ('' = nothing is left to say)
  function unreadLeft(notice, mine) {
    const n = unread(notice) ? parseInt(line(notice), 10) : 0, left = n - mine, one = left === 1;
    if (!n || !mine) return notice;
    return left <= 0 ? '' : left + ' steering note' + (one ? '' : 's') + ' arrived as this run was ending and ' + (one ? 'was' : 'were') + ' NOT applied — send ' + (one ? 'it' : 'them') + ' as a new message.';
  }
  // Text-only history consumers (the paired device) must never show transport JSON as agent prose.
  function displayRows(rows) {
    const out = [];
    const user = (row, message) => ({ ...row, role: 'user', sys: false, content: message.text, attachments: message.attachments });
    for (const row of Array.isArray(rows) ? rows : []) {
      if (!row) continue;
      const direct = decode(row.steeringWire || (row.steerEcho ? String(row.content || '').replace(/^\[steering\] /, '') : ''));
      if (direct) { out.push(user(row, direct)); continue; }
      const text = String(row.content || '');
      if (row.role !== 'assistant' || !text.includes('[steering] ' + PREFIX)) { out.push(row); continue; }
      const parts = text.split(/(?:^|\n)\[steering\] ([^\n]*)\n?/);
      for (let i = 0; i < parts.length; i++) {
        const note = i % 2 ? decode(parts[i]) : null;
        if (note) out.push(user(row, note));
        else if (parts[i].trim()) out.push({ ...row, content: i % 2 ? '[steering] ' + parts[i] : parts[i] });
      }
    }
    return out;
  }
  return { normalize, encode, decode, sameWire, containsWire, displayRows, unread, unreadLeft, stationLine, MAX_TEXT };
});
