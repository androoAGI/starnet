/* sidecar/providers/wire-json.js — THE ONE SERIALIZER for a model request body: JSON that never carries half a character.

   A JavaScript string is UTF-16. Any code that cuts text by .length or .slice (a tool-output clamp, a history squeeze, a
   title clip, a pasted file cut at its cap) can end on the first half of an emoji, a lone surrogate. JSON.stringify keeps
   it as the escape "\ud83d" (well-formed JSON since ES2019), and the provider decodes that into a string that is not valid
   Unicode and refuses the whole request: Anthropic answers HTTP 400 "no low surrogate in string", other endpoints a bare
   400. The bad half is saved with the history, so every later turn of that conversation fails the same way (support
   report 2026-11-22). Each known clipper is fixed at its source; this is the floor under all of them, including the ones
   not found yet: every adapter that POSTs a JSON body builds it here.

   wireJson(value) -> JSON.stringify(value), with every lone surrogate replaced by U+FFFD (the replacement character, what
   a UTF-8 encoder writes for one anyway). A valid pair is untouched: well-formed JSON.stringify writes pairs as the raw
   characters and escapes ONLY a lone half, so on its output every \uD800-\uDFFF escape is a lone half. An escape is real
   only after an odd run of backslashes: the text `\ud83d` typed by a person serializes as "\\ud83d" and stays as it is.
   The fast path costs one indexOf; nothing is copied when there is nothing to repair.

   wireRepairs(value) -> how many halves wireJson would replace (for tests and diagnostics). Pure: no IO, no clock. */
'use strict';

// an even run of backslashes (escaped backslashes, kept) then the escape itself; the lookbehind consumes nothing, so a
// run of lone halves back to back ("\ud83d\ud83d") is all found in one pass
const LONE_ESCAPE = /(?<!\\)((?:\\\\)*)\\u[dD][89a-fA-F][0-9a-fA-F]{2}/g;

function repairSerialized(json) {
  if (typeof json !== 'string' || (json.indexOf('\\ud') === -1 && json.indexOf('\\uD') === -1)) return { text: json, repaired: 0 };
  let repaired = 0;
  const text = json.replace(LONE_ESCAPE, (m, slashes) => { repaired++; return slashes + '\\ufffd'; });
  return { text, repaired };
}

function wireJson(value) {
  return repairSerialized(JSON.stringify(value)).text;
}

function wireRepairs(value) {
  return repairSerialized(JSON.stringify(value)).repaired;
}

module.exports = { wireJson, wireRepairs, repairSerialized };
