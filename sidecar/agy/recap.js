/* sidecar/agy/recap.js — WHAT A NEW SESSION IS TOLD OF THE CONVERSATION SO FAR (fix-antigravity 2026-12-21).

   Antigravity remembers a conversation only inside its own session, and a session ends: the station restarts, the chat is quiet for
   twenty minutes, the agent's access or purpose changes, its program dies. The chat stayed on the screen and the agent answered as if
   nobody had ever spoken. So the FIRST message of a new session carries the recent conversation above it, in the same one prompt: the
   words written to the agent and the words it answered. Never a system prompt, a tool call or a tool's result, and never again while
   that session lives (Antigravity terms §6: one message for agy's own loop, never a model fed by StarNet's).

   Bounded: the newest messages first, each cut at MESSAGE_MAX, TEXT_MAX together. When older ones are left out the text says so to
   the agent, and `note` says so to the person.

     recap({ messages, older?, runs? }) -> null | { text, kept, note }     null = there is nothing to tell
       messages   the run's own window, the new message last (any role: only what was written and what was answered is used)
       older      the chat holds messages from before that window
       runs       the conversation's history rows, newest first: how the turn before this one ended, when it did not end well. A
                  second go in a new session must know what the first one had already done
       text       goes above the new message; kept: how many messages it holds; note: for the person, '' when nothing was left out
   Pure: no clock, no io. */
'use strict';
const UserText = require('../../frontend/app/usertext.js');   // the one flattener of a message's text parts
const { isOutside } = require('./steps.js');

const TEXT_MAX = 40000, MESSAGE_MAX = 8000;
const str = v => (v == null ? '' : String(v));

function lastTurn(runs) {
  const r = (Array.isArray(runs) ? runs : []).find(x => x && !x.internal);
  if (!r || !isOutside(r.provider)) return '';
  if (r.reason === 'interrupted') return str(r.closedNote || r.error);
  if (r.reason === 'error') return str(r.error) || 'It ended on an error, so part of it may be done.';
  return r.reason === 'cancelled' ? 'It was stopped, so part of it may be done.' : '';
}

function recap(o) {
  const all = Array.isArray(o && o.messages) ? o.messages : [], said = [];
  for (const m of all.slice(0, Math.max(0, all.map(x => x && x.role).lastIndexOf('user')))) {
    const who = m && (m.role === 'user' ? 'User: ' : m.role === 'assistant' ? 'You: ' : '');
    const words = who ? str(UserText.flatten(m.content, UserText.DIRECTIVE)).trim() : '';
    if (words) said.push(who + (words.length > MESSAGE_MAX ? words.slice(0, MESSAGE_MAX).trimEnd() + ' … (the rest of this message is left out)' : words));
  }
  let from = said.length;
  for (let room = TEXT_MAX; from > 0 && said[from - 1].length <= room; from--) room -= said[from - 1].length;
  const kept = said.slice(from), left = from > 0 || !!(o && o.older), last = lastTurn(o && o.runs).trim();
  if (!kept.length && !left && !last) return null;
  const lines = ['This is a new session' + (kept.length ? ', so here is the conversation it carries on. All of it already happened: do none of it again unless the new message asks for it.' : '.')];
  if (left) lines.push('Older messages of this conversation are left out. If you need something from them, say that you do not have it.');
  lines.push(...kept);
  if (last) lines.push('Your last turn did not finish. ' + last);
  const has = kept.length === 1 ? 'the last message' : 'the last ' + kept.length + ' messages';
  return { text: lines.join('\n\n') + '\n\nThe new message:\n', kept: kept.length,
    note: !left ? '' : 'Antigravity starts fresh here: it ' + (kept.length ? 'has ' + has + ' of this chat, not the older ones.' : 'does not have the earlier messages of this chat.') };
}

module.exports = { recap, TEXT_MAX, MESSAGE_MAX };
