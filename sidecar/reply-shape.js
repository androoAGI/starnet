'use strict';
/* sidecar/reply-shape.js — THE REPLY SHAPE (2026-11-30, Andrew on a RIFT answer: "the output feels a bit too much and all
   over the place, hard to quickly understand and read").

   THE GAP. The desktop COMMS path told the model nothing about the SHAPE of a reply. Only the phone (index.js REMOTE_NOTE,
   "lead with the result") and the terminal (TERMINAL_NOTE, "short paragraphs") said anything. Left alone, a model writes
   its default report: a preamble, headed sections, bold-led bullets two or three sentences long, run ids, lock paths and
   commit hashes inline, and the one thing it needs from the Commander buried as bullet three of eight. A casual question
   ("did RIFT get anything out of this?") got ~350 words where ~70 said all of it. Claude Code, Codex and ChatGPT each ship
   this rule in their own prompts: answer first, length matched to the ask, structure only when the content has it.

   THE NOTE. One block for every run whose reply the Commander reads in a conversation: the desktop COMMS (surface
   'interactive') and an owner-trusted channel (a Telegram DM). Not for internal self-talk (its system is verbatim by
   contract), a delegated worker (its reader is its lead, which needs the evidence), a routine or other unattended run, or
   a GRANTED run (a /v1 client app owns its own reply format). It never weakens a truth rule: uncertainty is still said,
   in a clause, and a code-change report still names its files and verification (the [HARNESS] work-discipline line,
   which the note restates in one sentence). The [HARNESS] note of the same run closes on "answer the Commander in the
   [REPLY SHAPE] form" instead of "a clear final report" (index.js replyShapeOn): with "final report" left in, Sonnet kept
   going back to bold-labelled sections.

   THE COMMANDER'S OWN SETTING WINS. A persona's LENGTH trait (frontend/app/personas.js: Terse / Detailed / Thorough) and
   its CUSTOM STYLE ride the persona's EFFECTIVE STYLE block. compose() writes a LENGTH line on EVERY persona (unset, it is
   "Be concise but include what the user needs.", which agrees with this note), so the note's last sentence yields only to
   one that asks for MORE detail: a Commander who picked Detailed or Thorough is never overruled by a default.

   MEASURED (2026-11-30, `claude -p` with the station's real COMMS system prompt, trunk vs this note, the same facts and the
   same casual question): Opus 253 / 258 words with 8-9 bold labels -> 92 / 115 words with 1; Sonnet ~245 -> ~145.

   No per-run value is in it, so it rides the cached system prefix. Pure: no environment, no clock. */

const NOTE = '\n\n[REPLY SHAPE] The Commander reads replies in a chat panel and should get the point in five seconds. '
  + 'Your first sentence is the answer itself, no preamble. A question gets an answer, not a report: under about 80 words '
  + 'for a quick one. Never retell everything your tools found; keep only what changes the Commander\'s picture, and they '
  + 'can ask for more. Leave out ids, paths, hashes, counts and how you checked unless they are needed to act. Headers and '
  + 'bullets only for real lists. Uncertainty is a clause, not a section. A code change still names its files and how it '
  + 'was verified. End with the one thing you need from them, if any. A line before a tool call is one short clause. '
  + 'If your persona\'s LENGTH or CUSTOM STYLE asks for more detail, follow it.';

/* PICTURES (Andrew 11-30: "the model should be more free to paint the picture of the output however it needs through charts
   graphs etc."). The desktop COMMS draws a ```visual block (frontend/app/comms-visual.js: HTML or SVG in a sealed frame,
   dressed in the station's look, with a kit of parts). Only the desktop COMMS can draw one: a terminal, the editor bridge,
   the phone and a channel DM would show the raw HTML, so this rides only a run the desktop page started (paneClient
   'comms'). Byte-stable, so it rides the cached prefix right after the [REPLY SHAPE] block. Never on a small local model's
   LEAN request (index.js leanRun, SMALL-MODEL FIT): its ~450 tokens pushed a one-word 4B task past the 16K window it must
   hold (test/ollama-small-fit.e2e.test.js), and a 4B model is no painter of inline SVG; [REPLY SHAPE] still rides it. */
const VISUAL_NOTE = '\n\n[PICTURES] COMMS draws pictures, and the Commander takes in a picture faster than a paragraph. '
  + 'Whenever your answer holds numbers, a status, events over time, a comparison or more than two findings, show them in '
  + 'a ```visual block (HTML or inline SVG, rendered in the reply in the station\'s style) instead of bullets; options '
  + 'side by side are a .grid of .card or a table. COMMS lays such a reply out as a briefing by itself: your first one or '
  + 'two sentences become the headline, the prose after the picture folds under DETAILS, your last line stays in view. '
  + 'So write: answer, picture, plain sentences, then one short line with the ask or next step; no HTML outside the '
  + 'visual block. Parts: <div class="stats">'
  + '<div class="stat"><b>39.75</b><span>this week</span></div></div>; <div class="bars"><div class="bar"><span>Thu</span>'
  + '<i style="--v:100%"></i><em>12.40</em></div></div>; a trend: <svg class="chart" viewBox="0 0 400 140"> with <path '
  + 'class="area">, <polyline class="line">, <circle class="dot gold" r="4">, <line class="base">, <rect class="band">, '
  + '<text class="lbl"> (plot y 10 = max to 110 = zero, labels at y 132); shares: <div class="split"><div class="donut" '
  + 'style="--seg:conic-gradient(var(--gold) 0 45%,var(--ph) 0 81%,var(--ph2) 0 94%,var(--ph3) 0)"><b>39.75</b></div>'
  + '<div class="legend"><div class="gold"><span>CYPHER</span><b>17.90</b><em>45%</em></div> (rows gold, plain, dim, '
  + 'faint match those tones)</div></div>; <i class="meter" style="--v:55%"></i> in a table cell; <ol class="timeline">'
  + '<li><time>Oct 12</time><b>what</b> detail</li></ol>; .grid of .card, .tag, h3 titles. Class gold marks what needs '
  + 'the Commander, dim what is quiet. No network or remote images. Short labels; never repeat the prose in the picture.';

// whether a run's reply is read by the Commander in a conversation (see the header for each exclusion)
function rides(o) {
  const r = o || {};
  if (r.internal || r.delegatedBy || r.grantedRun) return false;
  return r.surface === 'interactive' || !!r.ownerTrusted;
}

function note(o) { return rides(o) ? NOTE : ''; }

// whether the reader is the desktop COMMS, the one surface that draws a ```visual block
function picturesRide(o) { const r = o || {}; return rides(r) && r.surface === 'interactive' && !r.ownerTrusted && r.paneClient === 'comms' && !r.lean; }

module.exports = { NOTE, VISUAL_NOTE, rides, note, picturesRide };
