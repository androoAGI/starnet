/* node test/question-words-kept.test.js — WORDS TYPED UNDER A QUESTION STAY WITH IT (0.17.0, walked by hand).
   A question answered in own words has a box of its own (taskconversation.js). Half an answer typed there was gone after a look at another
   chat, while the message box keeps its words. They are kept the same way now (composer.js, the chat's draft), closing StarNet included, for
   that question alone, until it is answered, skipped or asked no more. */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js'), { event } = require('./helpers/page-dom.js');

const asks = (p, id, text) => p.station.refuse.set('/api/task-briefs', { status: 200, body: { ok: true, briefs: text ? [{ id: 'tb_1', key: 'stream:' + id, streamId: id, agentId: 'agent', status: 'clarifying', updatedAt: 5000,
  questions: [{ text, dimension: 'audience', mode: 'conversation', options: ['The regulars'], askedAt: 4000, answer: '' }] }] : [] } });
const box = p => p.document.querySelector('#chat-log .tc-answer');
const type = async (p, text) => { const b = box(p); b.value = text; b.dispatchEvent(event('input')); await p.settle(); };
const click = async (p, sel) => { p.document.querySelector('#chat-log ' + sel).onclick(); await p.settle(); };
const start = async () => { const p = await open(), chat = p.chat('Launch', 'agent'); await p.go(chat); await p.send('shape it'); await p.station.runs[p.station.runs.length - 1].end('ok'); asks(p, chat.id, 'Who is it for?');
  await p.go(p.chat('Other', 'mira')); await p.go(chat); await p.sleep(60); return { p, chat, id: chat.id }; };
const away = async (p, chat) => { await p.go(p.chat('Third', 'mira')); await p.go(chat); await p.sleep(60); };

(async () => {
  {
    const { p, chat, id } = await start(); A.eq(box(p).value, '', 'the box starts empty');
    await type(p, 'People from the bakery'); await away(p, chat); A.eq(box(p).value, 'People from the bakery', 'back in the chat: the words are there');
    A.eq(p.box(), '', 'and not in the message box');
    const q = await p.reopen(); if (q.now().id !== id) await q.go(id); await q.sleep(80);
    A.eq([box(q).value, q.box()], ['People from the bakery', ''], 'closed and opened: there again, in its own box');
    const n = q.station.runs.length; await click(q, '.tc-actions .primary');
    A.ok(q.station.runs.length === n + 1 && /People from the bakery/.test(q.station.runs[n].said), 'the answer goes as before');
    await q.station.runs[n].end('ok'); const again = q.Workstreams.get(id); await away(q, again); A.eq(box(q).value, '', 'answered: the box is empty the next time');
  }
  { // another question, a skip, and a question that is no more
    const { p, chat, id } = await start(); await type(p, 'half'); asks(p, id, 'Where will it hang?'); await away(p, chat); A.eq(box(p).value, '', 'another question does not get them');
    await type(p, 'over the door'); const n = p.station.runs.length; await click(p, '.tc-skip'); await p.station.runs[n].end('ok'); await away(p, chat); A.eq(box(p).value, '', 'skipped: gone');
    await type(p, 'left'); asks(p, id, ''); await away(p, chat); asks(p, id, 'Where will it hang?'); await away(p, chat); A.eq(box(p).value, '', 'answered elsewhere: gone');
  }
  A.report('question-words-kept');
})().catch(e => { console.error(e); process.exit(1); });
