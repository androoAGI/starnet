/* sidecar/channels/next-turn.js — WHAT IS SENT TO A CHAT WHILE AN OUTSIDE AGENT IS STILL WORKING THERE (0.17 finding B12).

   StarNet's own loop reads a follow-up at its next step (hub.js, A FOLLOW-UP JOINS THE RUN IN FLIGHT). An outside agent (Antigravity,
   agy/runner.js) takes one message at a time and reads nothing while it works: the chat was told "Added to the task that is already
   running" about words nobody ever saw. Stopping it for the newer message is no better: its job would end half done, and StarNet can
   neither undo nor carry on what it did. So the message waits, in order, and is then a message like any other: once, with a run and
   an answer of its own.
     · Its receipt stays pending all the while. If StarNet stops first, the notice about the job that was cut off names it too (hub.js
       reportInterruptedAttempt): it may only make sense with that job, so the person decides. If that job had ended, it simply runs.
     · When the job before it is cut short (/stop, E-STOP, the desk's STOP, a quit), what waits is not sent, and the chat is told so.
     · An edit of a message that still waits takes its place: the words it corrects were never sent, so they never are.

   makeNextTurn({ live(chatId) -> a run is in flight there }) -> {
     busy(chatId) -> bool               something waits there, or its turn has just come
     holds(chatId) -> bool              something waits there still, whoever has the run in flight
     waits(chatId, messageId) -> bool   that message is one of them
     corrected(chatId, messageId)       its words were edited: they no longer go, and its place is kept for the edit (join)
     join(chatId, { ids, messageId, edited, text, run(inPlace) }) -> Promise   what its turn came to. ids = its receipts; inPlace = it
                                        took the place of the message it edits. undefined when that turn never came
     over(chatId)                       the run that was in flight there has left: the oldest one goes
     drop(chatId) -> [{ ids, text }]    all of them are taken back, oldest first: the caller settles their receipts and says so }
   waiting(who, asks) / notSent(who, texts) / neverSent(texts) / estopped(texts) -> the words for it (who: the agent's name, '' = not known).
   Pure: no clock, no io. */
'use strict';

const LISTED_MAX = 5, TEXT_MAX = 80;

function makeNextTurn(d) {
  const lines = new Map();   // chatId -> { waiting: oldest first, going: the one whose turn it is }

  function pump(key) {
    const line = lines.get(key);
    if (!line || line.going || d.live(key)) return;
    line.going = line.waiting.shift() || null;
    if (line.going) line.going.go(); else lines.delete(key);
  }
  function busy(chatId) { return lines.has(String(chatId)); }
  function holds(chatId) { const line = lines.get(String(chatId)); return !!line && line.waiting.some(w => !w.gone); }
  const same = (messageId) => w => !!w.messageId && w.messageId === String(messageId == null ? '' : messageId);
  function waits(chatId, messageId) {
    const line = lines.get(String(chatId));
    return !!line && line.waiting.some(same(messageId));
  }
  function join(chatId, item) {
    const key = String(chatId), line = lines.get(key) || { waiting: [], going: null };
    const me = { ids: item.ids || [], messageId: String(item.messageId == null ? '' : item.messageId), text: String(item.text || ''), go: null, gone: false };
    // a joined bubble (more than one receipt) holds words this edit does not repeat: that one stays, and the edit follows it
    const is = same(me.messageId), at = item.edited ? line.waiting.findIndex(w => is(w) && w.ids.length <= 1) : -1;
    const turn = new Promise(resolve => { me.go = resolve; }).then(() => (me.gone ? undefined : item.run(at >= 0)));
    lines.set(key, line);
    if (at < 0) line.waiting.push(me);
    else { const was = line.waiting[at]; line.waiting[at] = me; was.gone = true; was.go(); }
    pump(key);
    // a turn that started no run (it was refused before one) still lets the next one go
    return turn.finally(() => { if (line.going === me) { line.going = null; pump(key); } });
  }
  // a joined bubble keeps its words (join), so it stays as it is
  function corrected(chatId, messageId) {
    const line = lines.get(String(chatId));
    if (line) for (const w of line.waiting) if (same(messageId)(w) && w.ids.length <= 1) w.gone = true;
  }
  function over(chatId) {
    const key = String(chatId), line = lines.get(key);
    if (line) { line.going = null; pump(key); }
  }
  function drop(chatId) {
    const line = lines.get(String(chatId)), all = line ? line.waiting.splice(0) : [], left = all.filter(w => !w.gone);
    for (const w of all) { w.gone = true; w.go(); }
    return left.map(w => ({ ids: w.ids, text: w.text }));
  }
  return { busy, holds, waits, corrected, join, over, drop };
}

function named(texts) {
  const all = texts.map(t => String(t || '').replace(/\s+/g, ' ').trim()).map(t => (t ? '"' + (t.length > TEXT_MAX ? t.slice(0, TEXT_MAX - 1) + '…' : t) + '"' : 'a file with no words'));
  const left = all.length - LISTED_MAX;
  return all.slice(0, LISTED_MAX).join('; ') + (left > 0 ? '; and ' + left + ' more' : '');
}
// asks: the run is paused on a permission keyboard, which only a tap answers
function waiting(who, asks) {
  who = who || 'The agent';
  return asks ? '↪ ' + who + ' is waiting for your answer to the permission request above. Tap Allow or Deny there (a typed yes or no does not answer it). It gets this message when it is done.'
    : '↪ ' + who + ' is still working on the message before this one. It gets this one when that is done.';
}
function notSent(who, texts) {
  return '↪ Not sent to ' + (who || 'the agent') + ': ' + named(texts) + '. Send ' + (texts.length === 1 ? 'it' : 'them') + ' again if you still want ' + (texts.length === 1 ? 'it' : 'them') + '.';
}
// E-STOP: what an update, a backup or a full lane kept for later in this chat (delivery-ledger.js haltKept)
function estopped(texts) {
  const one = texts.length === 1;
  return '⏹ E-STOP was pressed in the station, so what was waiting here will not run: ' + named(texts) + '. Send ' + (one ? 'it' : 'them') + ' again if you still want ' + (one ? 'it' : 'them') + '.';
}
// the end of the notice about a job StarNet's stop cut off
function neverSent(texts) {
  if (!texts.length) return '';
  return texts.length === 1 ? ' Your follow-up was never sent: ' + named(texts) + '. Send that again if you still want it.'
    : ' Your ' + texts.length + ' follow-ups were never sent: ' + named(texts) + '. Send those again if you still want them.';
}

module.exports = { makeNextTurn, waiting, notSent, neverSent, estopped };
