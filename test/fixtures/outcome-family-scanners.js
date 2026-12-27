/* Static source scanners for test/outcome-family.census.test.js. */
'use strict';
const crypto = require('crypto');
const RunOutcome = require('../../frontend/app/runoutcome.js');

// review 7.1, CHAT_RECEIVER: the same gate on ANY name a file assigns a chat round trip's reply to (`const dRes = await deps.chat(…)`,
// `const response = await generate(…)`, `const qRes = await nightshiftChat(…)`): REPLY_GATE read only receivers named res / result / reply, so
// the page autopilot's three replies (a cut draft became a finished desk draft, or a real file) and the session starters' never reached it
// (the round trips by name: Harness.chat / deps.chat / stationIO.chat / st.chat, deps.generate / generate, nightshiftChat — never a lookup
// such as resolveChat / peekChat / effectiveVoiceChat)
const CHAT_RECEIVER = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:await\s+)?(?:until\(\s*)?(?:[A-Za-z_$][\w$]*\.)*(?:chat|generate|nightshiftChat)\s*\(/g;
// review 7.2, the RELAY: a receiver handed on through `await Promise.race([name, …])` or `await until(name)` is a receiver too (the wire
// preflight assigned its Harness.chat to `call` and raced it into the reply it gated; pitchstore.js's first move does the same), followed to
// its last receiver
const esc$ = s => s.replace(/\$/g, '\\$');
function replyGateIn(text) {
  const names = new Set();
  for (let m = CHAT_RECEIVER.exec(text); m; m = CHAT_RECEIVER.exec(text)) names.add(m[1]);
  CHAT_RECEIVER.lastIndex = 0;
  for (let grew = names.size > 0; grew;) {
    grew = false;
    const from = '(?:' + Array.from(names).map(esc$).join('|') + ')';
    const RELAY = new RegExp('\\b(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*await\\s+(?:Promise\\.race\\(\\s*\\[\\s*' + from + '\\b|until\\(\\s*' + from + '\\s*[,)])', 'g');
    for (let m = RELAY.exec(text); m; m = RELAY.exec(text)) if (!names.has(m[1])) { names.add(m[1]); grew = true; }
  }
  if (!names.size) return null;
  const n = '(' + Array.from(names).map(esc$).join('|') + ')';
  return new RegExp('\\b' + n + '\\s*&&\\s*!\\s*\\1\\.error\\b|!\\s*' + n + '\\s*\\|\\|\\s*\\2\\.error\\b|\\|\\|\\s*\\(\\s*' + n + '\\s*&&\\s*\\3\\.error\\s*\\)\\s*\\)\\s*\\{|\\bif\\s*\\(\\s*' + n + '\\.error\\s*\\|\\|');
}

/* review 9.3, THE ERROR BEAT: a listener on agent.run.error that SAYS a failure — a fault word, the failure's tone or its red — decided from the
   error EVENT alone. A provider safety block emits agent.run.error and ends the run refused, and the floor ticked "RUN FAULT" in red, strobed the
   desk red and had the agent say "something failed" (world.js): no line shape above reads a listener's body. A beat passes when its body reads
   the error's code (RunOutcome / failureCode); none is listed today. */
const ERROR_BEAT_HEAD = /\.on\(\s*(['"])agent\.run\.error\1\s*,\s*\(?\s*[\w$]*\s*\)?\s*=>\s*\{/g;
const ERROR_BEAT_SAYS = /FAULT|\bfail|\bbroke\b|['"]bad['"]|#ff4a3d|--bad\b/i;
function errorBeatsIn(text) {
  const out = [];
  for (let m = ERROR_BEAT_HEAD.exec(text); m; m = ERROR_BEAT_HEAD.exec(text)) {
    const lineStart = text.lastIndexOf('\n', m.index) + 1, lineEnd = text.indexOf('\n', m.index);
    const headLine = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
    const indent = (/^\s*/.exec(headLine) || [''])[0];
    const close = text.indexOf('\n' + indent + '});', m.index);
    const body = /\}\);?\s*$/.test(headLine) ? headLine : text.slice(m.index, close < 0 ? text.length : close);
    if (ERROR_BEAT_SAYS.test(body) && !/RunOutcome|failureCode/.test(body)) out.push({ line: text.slice(0, m.index).split('\n').length, head: headLine.trim() });
  }
  ERROR_BEAT_HEAD.lastIndex = 0;
  return out;
}

const OUTCOME_VOCAB = new Set(RunOutcome.OUTCOMES.concat(Object.keys(RunOutcome.BY_REASON)));
// a vocabulary word -> its outcome (an outcome is itself; an end reason resolves): the census reads it from the resolver's own table
const wordOutcome = w => RunOutcome.isOutcome(w) ? w : RunOutcome.resolve({ reason: w }).outcome;
const MAP_LITERAL = /\{(?:[^{}]|\{[^{}]*\})*\}/g;
/* EVERY BRACE PAIR (review 8.1). MAP_LITERAL alone is a CONSUMING one-level regex: a block whose inner braces nest one level deep (a whole
   function body) matched as one "literal" and swallowed every map inside it, so the presence card's endLabel map, the project home's worker
   words and the LOOPS window's binding words were never examined. objectSpans walks the source from every '{' to its matching '}' — strings,
   comments, template literals (and their ${…}) and regex literals skipped — and outcomeMapsIn reads every span (and every MAP_LITERAL match,
   so no map either way of reading finds is lost). */
const REGEX_BEFORE = /[(,=:[!&|?{};+\-*%<>~^}]/;
const REGEX_KEYWORD = /(?:^|[^\w$.])(?:return|typeof|case|in|of|void|delete|throw|new|else|do|yield|await)$/;
function objectSpans(text) {
  const spans = [], stack = [];
  const n = text.length;
  let i = 0, inTpl = false, prev = '';
  while (i < n) {
    const c = text[i];
    if (inTpl) {
      if (c === '\\') { i += 2; continue; }
      if (c === '`') { inTpl = false; prev = 'a'; i++; continue; }
      if (c === '$' && text[i + 1] === '{') { stack.push({ tpl: true }); inTpl = false; prev = '{'; i += 2; continue; }
      i++; continue;
    }
    if (c === '/' && text[i + 1] === '/') { const nl = text.indexOf('\n', i); i = nl < 0 ? n : nl; continue; }
    if (c === '/' && text[i + 1] === '*') { const e = text.indexOf('*/', i + 2); i = e < 0 ? n : e + 2; continue; }
    if (c === '\'' || c === '"') {
      let j = i + 1;
      while (j < n && text[j] !== c && text[j] !== '\n') { if (text[j] === '\\') j++; j++; }
      i = j + 1; prev = 'a'; continue;
    }
    if (c === '`') { inTpl = true; i++; continue; }
    if (c === '/' && (!prev || REGEX_BEFORE.test(prev) || REGEX_KEYWORD.test(text.slice(Math.max(0, i - 12), i).trimEnd()))) {
      let j = i + 1, cls = false;
      while (j < n && text[j] !== '\n') { const d = text[j]; if (d === '\\') { j += 2; continue; } if (cls) { if (d === ']') cls = false; } else if (d === '[') cls = true; else if (d === '/') break; j++; }
      i = j + 1; prev = 'a'; continue;
    }
    if (c === '{') stack.push({ start: i });
    else if (c === '}') {
      const top = stack.pop();
      if (top && top.tpl) { inTpl = true; i++; continue; }
      if (top && top.start != null) spans.push([top.start, i + 1]);
    }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  return spans;
}
// the top-level `key: value` entries of an object literal's source (strings, comments and nested brackets skipped)
function topEntries(src) {
  const body = src.slice(1, -1), parts = [];
  let depth = 0, q = '', cur = '';
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (q) { cur += c; if (c === '\\') { cur += body[++i] || ''; continue; } if (c === q) q = ''; continue; }
    if (c === '/' && body[i + 1] === '/') { const nl = body.indexOf('\n', i); i = nl < 0 ? body.length : nl; continue; }
    if (c === '/' && body[i + 1] === '*') { const e = body.indexOf('*/', i + 2); i = e < 0 ? body.length : e + 1; continue; }
    if (c === '\'' || c === '"' || c === '`') { q = c; cur += c; continue; }
    if ('([{'.indexOf(c) >= 0) depth++;
    else if (')]}'.indexOf(c) >= 0) depth--;
    if (c === ',' && depth === 0) { parts.push(cur); cur = ''; continue; }
    cur += c;
  }
  if (cur.trim()) parts.push(cur);
  return parts.map(p => /^\s*(?:'([A-Za-z_]+)'|"([A-Za-z_]+)"|([A-Za-z_$][\w$]*))\s*:\s*([\s\S]*)$/.exec(p)).filter(Boolean)
    .map(m => ({ key: m[1] || m[2] || m[3], value: m[4].replace(/\s+/g, ' ').trim() }));
}
function outcomeMapsIn(text) {
  const out = [], cands = new Map();   // span start -> its source (a brace pair first; a MAP_LITERAL match only where no pair starts)
  for (const [a, b] of objectSpans(text)) if (b - a <= 20000) cands.set(a, text.slice(a, b));
  for (let m = MAP_LITERAL.exec(text); m; m = MAP_LITERAL.exec(text)) if (!cands.has(m.index)) cands.set(m.index, m[0]);
  MAP_LITERAL.lastIndex = 0;
  for (const [index, src] of [...cands.entries()].sort((x, y) => x[0] - y[0])) {
    const m = { 0: src, index };
    const entries = topEntries(m[0]).filter(e => OUTCOME_VOCAB.has(e.key));
    if (new Set(entries.map(e => e.key)).size < 3) continue;
    const byOutcome = new Map();
    for (const e of entries) { const o = wordOutcome(e.key); if (!byOutcome.has(o)) byOutcome.set(o, e.value); }
    const missing = RunOutcome.OUTCOMES.filter(o => !byOutcome.has(o));
    const shared = [];
    const seen = new Map();
    for (const [o, v] of byOutcome) { if (seen.has(v)) shared.push(seen.get(v) + '=' + o); else seen.set(v, o); }
    const lineNo = text.slice(0, m.index).split('\n').length;
    out.push({ line: lineNo, head: text.split('\n')[lineNo - 1], src: m[0], missing, shared });
  }
  MAP_LITERAL.lastIndex = 0;
  return out;
}

/* OUTCOME_MAPS: file -> [[the map's EXACT head line (trimmed), its content's digest, why its fold is legitimate]]. Review 9 (8.3: a row matched by a
   SUBSTRING needle anywhere in the map — "const FINISH = {", "out_of_budget: 'budget limit reached'" — so a new fold added inside an allowlisted
   map still passed): a row allows ONE map, the one whose head line is exactly its anchor and whose source (whitespace collapsed) hashes to its
   digest. Any edit to an allowlisted map fails here until its row is re-justified; the failure prints the head and digest the map has now. */
const mapDigest = m => crypto.createHash('sha256').update(m.src.replace(/\s+/g, ' ').trim()).digest('hex').slice(0, 12);
const mapRowFor = (table, rel, m) => (table[rel] || []).find(([head, digest]) => m.head.trim() === head && mapDigest(m) === digest);

module.exports = { replyGateIn, errorBeatsIn, OUTCOME_VOCAB, objectSpans, topEntries, outcomeMapsIn, mapDigest, mapRowFor };
