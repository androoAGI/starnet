/* sidecar/agy/recap.js — WHAT A NEW SESSION IS TOLD OF THE CONVERSATION SO FAR (fix-antigravity 2026-12-21).

   Antigravity remembers a conversation only inside its own session, and a session ends: the station restarts, the chat is quiet for
   twenty minutes, the agent's access or purpose changes, its program dies. The chat stayed on the screen and the agent answered as if
   nobody had ever spoken. So the FIRST message of a new session carries the recent conversation above it, in the same one prompt: the
   words written to the agent and the words it answered. Never a system prompt, a tool call or a tool's result, and never again while
   that session lives (Antigravity terms §6: one message for agy's own loop, never a model fed by StarNet's).

   Bounded, because it is spent from the person's own Google plan (Andrew 12-22: keep it, but never overuse the subscription): the
   newest messages first, TEXT_MAX together (about 3,000 tokens). The last question and its answer may run to LAST_MAX each, older
   ones to MESSAGE_MAX. A longer one keeps its beginning and its END: what it asks usually stands last ("A or B?"), and that is what the
   new message answers. What is cut or left out is said to the agent in the text and to the person in `note`.

     recap({ messages, older?, runs? }) -> null | { text, kept, note }     null = there is nothing to tell
       messages   the run's own window, the new message last (any role: only what was written and what was answered is used)
       older      the chat holds messages from before that window
       runs       the conversation's history rows, newest first: how the turn before this one ended, when it did not end well. A
                  second go in a new session must know what the first one had already done
       text       goes above the new message; kept: how many messages it holds; note: for the person, '' when it holds the whole chat
   Pure: no clock, no io. */
'use strict';
const UserText = require('../../frontend/app/usertext.js');   // the one flattener of a message's text parts
const { isOutside } = require('./steps.js');

const TEXT_MAX = 12000, LAST_MAX = 5000, MESSAGE_MAX = 2000, CUT = ' … (the middle of this message is left out) … ';
const str = v => (v == null ? '' : String(v));

function lastTurn(runs) {
  const r = (Array.isArray(runs) ? runs : []).find(x => x && !x.internal);
  if (!r || !isOutside(r.provider)) return '';
  if (r.reason === 'interrupted') return str(r.closedNote || r.error);
  if (r.reason === 'error') return str(r.error) || 'It ended on an error, so part of it may be done.';
  return r.reason === 'cancelled' ? 'It was stopped, so part of it may be done.' : '';
}

function shorten(words, max) {
  const tail = Math.floor(max * 0.4);
  return words.slice(0, max - tail).trimEnd() + CUT + words.slice(-tail).trimStart();
}

/* A GOAL'S PASS (trigger 'loop') is whole by itself: the objective, the folder as it is now and the ledger of every pass. Of the
   passes before it, only what the last one answered goes along. */
function lastPass(messages) {
  const all = Array.isArray(messages) ? messages : [], at = all.map(m => m && m.role).lastIndexOf('user');
  const answer = all.slice(0, Math.max(0, at)).filter(m => m && m.role === 'assistant' && str(UserText.flatten(m.content, UserText.DIRECTIVE)).trim()).pop();
  return (answer ? [answer] : []).concat(all.slice(Math.max(0, at)));
}

function recap(o) {
  const all = Array.isArray(o && o.messages) ? o.messages : [], said = [];
  for (const m of all.slice(0, Math.max(0, all.map(x => x && x.role).lastIndexOf('user')))) {
    const who = m && (m.role === 'user' ? 'User: ' : m.role === 'assistant' ? 'You: ' : '');
    const words = who ? str(UserText.flatten(m.content, UserText.DIRECTIVE)).trim() : '';
    if (words) said.push({ who, words });
  }
  const kept = [];
  let from = said.length, cut = false;
  for (let room = TEXT_MAX; from > 0; from--) {
    const { who, words } = said[from - 1], max = said.length - from < 2 ? LAST_MAX : MESSAGE_MAX, long = words.length > max;
    const line = who + (long ? shorten(words, max) : words);
    if (line.length > room) break;
    room -= line.length; cut = cut || long; kept.unshift(line);
  }
  const left = from > 0 || !!(o && o.older), last = lastTurn(o && o.runs).trim();
  if (!kept.length && !left && !last) return null;
  const lines = ['This is a new session' + (kept.length ? ', so here is the conversation it carries on. All of it already happened: do none of it again unless the new message asks for it.' : '.')];
  if (left) lines.push('Older messages of this conversation are left out. If you need something from them, say that you do not have it.');
  lines.push(...kept);
  if (last) lines.push('Your last turn did not finish. ' + last);
  const has = kept.length === 1 ? 'the last message' : 'the last ' + kept.length + ' messages';
  return { text: lines.join('\n\n') + '\n\nThe new message:\n', kept: kept.length,
    note: !left && !cut ? '' : 'Antigravity starts fresh here: it ' + (!kept.length ? 'does not have the earlier messages of this chat.'
      : left ? 'has ' + has + ' of this chat, not the older ones.' + (cut ? ' Long ones are cut short.' : '') : 'has this chat, with the long messages cut short.') };
}

module.exports = { recap, lastPass, TEXT_MAX, LAST_MAX, MESSAGE_MAX, CUT };
