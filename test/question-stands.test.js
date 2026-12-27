/* node test/question-stands.test.js — A QUESTION THAT WAITS STANDS IN ITS CHAT, ONCE, UNTIL IT IS ANSWERED (0.17.0, after the joined build was
   walked by hand).
   An agent asked with answers to pick, StarNet was closed and opened: the chat ended with the person's own message, no question and no keys,
   and the crew list said the agent was idle. The question is the station's (a task brief); its card is in no history, so the read of the chat's
   rows that lands after it drew the chat again without it, or put the rows under it. The real COMMS page runs here on a stand-in station
   (test/helpers/chat-rig.js); NEEDS YOU's row for such a question is the list the crew rail and the bell both read. */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');

const ASK = 'Which colour do you want?';
const brief = (chat, more) => Object.assign({ id: 'tb_1', key: 'stream:' + chat, streamId: chat, agentId: 'agent', status: 'clarifying', updatedAt: 5000,
  questions: [{ text: ASK, dimension: 'audience', options: ['Red', 'Blue'], askedAt: 4000, answer: '' }] }, more);
const holds = (p, ...briefs) => p.station.refuse.set('/api/task-briefs', { status: 200, body: { ok: true, briefs } });   // what the station keeps open
const keys = p => [...p.document.querySelectorAll('#chat-log .choice-row button')].map(b => b.textContent);
const press = async (p, label) => { [...p.document.querySelectorAll('#chat-log .choice-row button')].find(b => b.textContent === label).onclick(); await p.settle(); };
const shown = p => p.lines().filter(t => !/^TODAY/.test(t)).map(t => /Which colour/.test(t) ? 'QUESTION' : t.replace(/^.*?(hello|hi|pick one|done, red).*$/, '$1'));
const waits = p => p.get('NeedsYou').items().map(i => [i.wsId, i.what]);
const reads = async p => { await p.get('NeedsYou').readQuestions(); await p.settle(); };

(async () => {
  // a person asked, the agent's question is open, StarNet is closed
  const left = async () => { const a = await open(), chat = a.chat('Launch', 'agent'); await a.go(chat); await a.send('pick one'); await a.close(); holds(a, brief(chat.id)); return { a, id: chat.id }; };
  for (const [slow, late] of [['/api/transcript', 'the chat is read after the question'], ['/api/task-briefs', 'the question is read after the chat']]) {
    const { a, id } = await left(), release = a.station.hold(slow), b = await open({ disk: a.disk, station: a.station });
    if (b.now().id !== id) await b.go(id);
    await release(); await b.sleep(80); await b.settle();
    A.eq(shown(b).slice(-2), ['pick one', 'QUESTION'], late + ': the question stands after the message it is about');
    A.eq(shown(b).filter(t => t === 'QUESTION').length, 1, late + ': once');
    A.eq(keys(b), ['Red', 'Blue', 'use your judgment'], late + ': with its keys');
    await reads(b);
    A.eq(waits(b), [[id, 'asks ' + ASK]], late + ': the crew list and the bell have it');
    await b.go(b.chat('Other', 'mira')); await reads(b);
    A.eq(waits(b).length, 1, late + ': having seen it is no answer');
    await b.go(id); A.eq([shown(b).filter(t => t === 'QUESTION').length, keys(b).length], [1, 3], late + ': there again on the way back');
    const n = b.station.runs.length; holds(b); await press(b, 'Red');
    const run = b.station.runs[n];
    A.ok(run && /Red/.test(run.said) && run.chat === id, late + ': the answer goes to the agent: ' + (run && run.said));
    await b.sleep(700); A.eq([shown(b).includes('QUESTION'), keys(b), waits(b)], [false, [], []], late + ': answered, nothing waits any more');
    await run.end('done, red'); await b.settle();
    const c = await b.reopen(); if (c.now().id !== id) await c.go(id); await c.sleep(80); await reads(c);
    A.eq([shown(c).includes('QUESTION'), keys(c), waits(c)], [false, [], []], late + ': and it does not come back');
  }
  { // the question was written in the reply (a TASK_QUESTION line): the station keeps it without a dimension
    const { a, id } = await left(), said = brief(id); delete said.questions[0].dimension; holds(a, said); const b = await open({ disk: a.disk, station: a.station }); if (b.now().id !== id) await b.go(id); await b.sleep(80); await reads(b);
    A.eq([keys(b).length, waits(b).length, b.get('NeedsYou').asking('agent'), b.get('NeedsYou').asking('mira')], [3, 1, true, false], 'it waits the same way, for that agent alone');
  }
  { // the agent has no desk: the step that places one stands aside for the question
    const { a, id } = await left(), b = await open({ disk: a.disk, station: a.station }); b.App.needsWorkstation = () => true;
    await b.go(b.chat('Other', 'mira')); b.station.write(id, 'assistant', 'hi', { ts: Date.now() });
    const release = b.station.hold('/api/transcript'); await b.go(id); await release(); await b.sleep(80); await b.settle();
    A.eq([shown(b).filter(t => t === 'QUESTION').length, keys(b)], [1, ['Red', 'Blue', 'use your judgment']], 'the question keeps its keys');
  }
  { // several asked at once: the station files an answer under the first one that is open
    const { a, id } = await left(), two = brief(id); two.questions.push({ text: 'Which size?', dimension: 'scope', options: ['S', 'L'], askedAt: 4001, answer: '' });
    holds(a, two); const b = await open({ disk: a.disk, station: a.station }); if (b.now().id !== id) await b.go(id); await b.sleep(80);
    A.eq(keys(b), ['Red', 'Blue', 'use your judgment'], 'the first one is offered');
  }
  { // a second window: the question comes with the finished turn, and one answered in the other window leaves
    const a = await open(), chat = a.chat('Launch', 'agent'); await a.go(chat); await a.send('pick one'); a.App.persist();
    const b = await open({ disk: a.disk, station: a.station, beside: true }); if (b.now().id !== chat.id) await b.go(chat.id);
    const later = async p => { await p.sleep(80); await p.ring(4000); await p.ring(600); await p.sleep(80); };
    A.eq(keys(b), [], 'nothing is asked yet');
    holds(a, brief(chat.id)); await a.station.runs[0].end('hi', 'clarifying'); await later(b);
    A.eq([shown(b).slice(-1), keys(b).length], [['QUESTION'], 3], 'the second window gets the question');
    holds(a); await a.send('red please'); const tick = async () => { await b.Chat.reconcileBackgroundAsks(await (await b.station.answer('/api/state/snapshot')).json()); await b.settle(); }; await tick();
    A.eq([shown(b).includes('QUESTION'), keys(b)], [false, []], 'answered in the first window: its keys leave the second');
    await a.station.runs.filter(r => r.chat).pop().end('done, red'); await later(b);
    A.eq(shown(b).slice(-1), ['done, red'], 'and the reply comes');
  }
  { // a short turn that nobody in the second window saw go by: the list finds the question, and the chat on screen follows it both ways
    const a = await open(), chat = a.chat('Launch', 'agent'); await a.go(chat); a.App.persist();
    const b = await open({ disk: a.disk, station: a.station, beside: true }), quiet = async () => { await reads(b); await b.ring(600); await b.ring(ms => ms > 1000 && ms < 4000); await b.sleep(80); await b.ring(600); await b.sleep(80); }; if (b.now().id !== chat.id) await b.go(chat.id); await reads(b);
    await a.send('pick one'); await a.station.runs.filter(r => r.chat).pop().end(); holds(a, brief(chat.id)); await quiet();
    A.eq([shown(b).slice(-2), keys(b).length, waits(b).length], [['pick one', 'QUESTION'], 3, 1], 'asked: message and question stand in the second window');
    const next = brief(chat.id, { updatedAt: 6000 }); next.questions[0].answer = 'Red'; next.questions.push({ text: 'Which size?', dimension: 'scope', options: ['S', 'L'], askedAt: 5500, answer: '' }); holds(a, next); await quiet();
    A.eq([shown(b).includes('QUESTION'), keys(b)], [false, ['S', 'L', 'use your judgment']], 'answered there and asked something else: the new question takes its place');
    holds(a); await quiet(); A.eq([shown(b).includes('QUESTION'), keys(b), waits(b)], [false, [], []], 'answered elsewhere: they leave');
  }
  { // a chat that is gone, or that is running, waits for nobody
    const { a, id } = await left(), b = await open({ disk: a.disk, station: a.station }); if (b.now().id !== id) await b.go(id);
    holds(b, brief(id), brief('ws_gone', { id: 'tb_2' }), brief('cron-1', { id: 'tb_3' })); await reads(b);
    A.eq(waits(b).map(w => w[0]), [id], 'only the chat that is there');
    await b.send('never mind, start'); A.eq([waits(b), shown(b).includes('QUESTION'), keys(b)], [[], false, []], 'a message to it takes the question along: no key is left for an answer already given');
  }
  A.report('question-stands');
})().catch(e => { console.error(e); process.exit(1); });
