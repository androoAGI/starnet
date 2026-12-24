/* node test/comms-stop-queue-tips.test.js — org(P27): the COMMS stop key and the queued pill say what they DO.
   In a group ■ is stop-all (GroupChat.stop → every agent), so its tip and aria-label say so; a direct chat keeps
   "Stop the running turn". A queued pill's tip says what that message really waits for. Both tips are data-tip (the station card), never a native title. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const A = require('./_assert.js');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const html = read('frontend/index.html');
const chat = read('frontend/app/chat.js');

const stopTag = (html.match(/<button id="chat-stop"[^>]*>/) || [''])[0];
A.ok(stopTag, 'COMMS keeps its stop key');
A.ok(!/\stitle=/.test(stopTag), 'the stop key carries no native title (OS tooltip)');
A.ok(/data-tip="Stop the running turn \(Esc\)"/.test(stopTag), 'a direct chat keeps today\'s stop wording as a data-tip');

const uc = chat.slice(chat.indexOf('function updateControls()'), chat.indexOf('function updateControls()') + 900);
A.ok(/conversationMode === 'group'/.test(uc), 'updateControls reads whether the open chat is a group');
A.ok(uc.includes("'Stop every agent in this chat (Esc)'") && uc.includes("'Stop every agent in this chat'"), 'a group stop key says it stops every agent (tip + aria-label)');
A.ok(uc.includes("'Stop the running turn (Esc)'") && uc.includes("'Stop the running turn'"), 'a direct chat stop key keeps its wording');
A.ok(/GroupChat\.stop\(\)/.test(chat.slice(chat.indexOf('function stopActive('), chat.indexOf('function stopActive(') + 600)), 'the group wording matches what stopActive does (GroupChat.stop = stop-all)');

// the whole function body (a fixed-length slice broke when the live-walk queue comment grew the function's head)
const rq = chat.slice(chat.indexOf('function renderQueued()'), chat.indexOf('function flushQueued('));
A.ok(!/pill\.title\s*=/.test(rq), 'the queued pill no longer uses a native title');
{
  // run the tip line for real: the clipped pill's whole message is readable in its tip, and the hint always survives the cap
  const line = rq.slice(rq.indexOf('      const when = '), rq.indexOf("const label = document.createElement('span')"));
  // the station as steerQueued and flushQueued see it: w.busy a run works, w.refused it would not take the message, w.full it had no room a moment ago
  const at = (arr, i, w) => { w = Object.assign({ busy: true }, w); let tip = null; const pill = { setAttribute: (k, v) => { if (k === 'data-tip') tip = v; } };
    const fns = ['qText', 'qAtts', 'qFiles', 'queuedWhen'].map(f => A.fnBody(chat, 'function ' + f + '(')).join('\n');
    const tag = (/tag\.textContent = ([^;]+);/.exec(rq.slice(rq.indexOf("className = 'queued-tag'; tag"))) || [])[1];
    const out = new Function('pill', 'arr', 'i', 'activeWs', 'isBusy', 'Channels', 'autoSteerWait', 'autoSteerFull', fns + '\nconst e = arr[i], t = qText(e);\n' + line + '\nreturn ' + tag + ';')(pill, arr, i, { id: 'ws1' }, () => w.busy, { runIdOf: () => 'run-1' }, new Map(w.refused || w.full ? [['ws1', 'run-1']] : []), new Set(w.full ? ['ws1'] : []));
    return [out, tip]; };
  const tipOf = t => at([t], 0)[1], q = (text, more) => Object.assign({ text, atts: [] }, more), img = { kind: 'image' }, doc = { kind: 'file' };
  /* EVERY KIND OF WAITING MESSAGE (0.17 audit, AGY-17): a /queue message said it joins the running task; it goes as a message of its own once
     the task is done, and so does everything behind it and whatever the running task would not take. */
  A.eq(at([q('a', { afterRun: true })], 0), ['next', '“a” · goes when the running task is done'], '/queue: after the task, never into it');
  A.eq(at([q('a', { afterRun: true, atts: [doc, img] })], 0), ['next', '“a” · goes with its 2 files when the running task is done'], '/queue with files: they go with it, then');
  A.eq(at([q('a', { afterRun: true }), 'b'], 1), ['next', '“b” · goes when the running task is done, after the message ahead of it'], 'behind a /queue message: the order holds, so it waits too');
  A.eq(at(['a', q('b', { afterRun: true })], 0), ['waiting', '“a” · waiting for delivery · joins the running task at its next step'], 'ahead of a /queue message: still joins');
  A.eq(at(['a', q('b', { afterRun: true })], 1), ['next', '“b” · goes when the running task is done'], 'a /queue message behind one that joins');
  A.eq(at([q('a', { atts: [img, img] })], 0), ['waiting', '“a” · joins the running task with its 2 photos'], 'an ordinary message takes its photos into the task');
  A.eq(at(['a'], 0, { refused: true }), ['next', '“a” · goes when the running task is done'], 'the running task would not take it: it goes afterwards');
  A.eq(at(['a'], 0, { full: true }), ['waiting', '“a” · waiting for room in the running task'], 'the running task had no room: it is tried again in a moment');
  A.eq(at([q('a', { afterRun: true })], 0, { full: true })[1], '“a” · goes when the running task is done', 'no room in the task says nothing about a /queue message');
  A.eq(at([q('', { uploads: [doc] })], 0), ['waiting', 'goes when its 1 file finishes uploading · ✕ takes it back to the message box'], 'an upload first');
  A.eq(at([q('', { hearing: true, uploads: [] })], 0)[1], 'goes when your last words are worked out · ✕ takes it back to the message box', 'spoken words first');
  A.eq(at(['a', 'b'], 1, { busy: false }), ['next', '“b” · goes after the message ahead of it'], 'nothing runs: only the one ahead is waited for');
  const long = 'please also rewrite the onboarding copy so it matches the new pricing page and keep it short';
  A.eq(tipOf(long), '“' + long + '” · waiting for delivery · joins the running task at its next step', 'the tip carries the full queued text the pill clips (it was the native title before)');
  const huge = 'x'.repeat(2000), ht = tipOf(huge);
  A.ok(ht.length <= 400 && /…” · waiting for delivery · joins the running task at its next step$/.test(ht), 'a message past the tip cap gives way, never the hint (tooltip.js keeps 400 chars)');
}
A.ok(/['"]\/steer['"]|\/steer\b/.test(chat.slice(chat.indexOf('SLASH COMMANDS'))), '/steer still exists, so the tip points at a real command');
A.report('comms-stop-queue-tips.test');
