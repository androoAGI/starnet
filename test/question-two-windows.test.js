/* node test/question-two-windows.test.js — ONE QUESTION, TWO WINDOWS, ONE RUN (0.17.0, walked by hand).
   An agent asked in one window and its run waited there; a second window of the same station offered that question as if the run were over.
   The answer there began a second run, which waited for the first (CONNECTING…), and once the first was answered as well a second paid run
   followed. The station's snapshot lists what its runs still wait on: the second window shows that ask itself and answers it through the same
   door. A question whose run is over is still answered with a new message (test/question-stands.test.js). */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');

const ASK = 'Which colour do you want?';
const q = more => Object.assign({ text: ASK, dimension: 'audience', options: ['Red', 'Blue'], askedAt: 4000, answer: '' }, more);
const says = (p, route, body) => p.station.refuse.set(route, { status: 200, body });
const waiting = (p, id, more) => { says(p, '/api/task-briefs', { ok: true, briefs: [{ id: 'tb_1', key: 'stream:' + id, streamId: id, agentId: 'agent', status: 'clarifying', updatedAt: 5000, questions: [q(more)] }] });
  says(p, '/api/state/snapshot', { ts: Date.now(), runs: [{ runId: 'r-first', agentId: 'agent', streamId: id, startedAt: 1 }],
    prompts: [{ runId: 'r-first', agentId: 'agent', leadAgentId: 'agent', promptId: 'p1', tool: 'brief.ask', streamId: id, argsSummary: JSON.stringify(Object.assign({ question: ASK, options: ['Red', 'Blue'], mode: 'choice' }, more)) }] }); };
const over = (p, id, runs) => says(p, '/api/state/snapshot', { ts: Date.now(), runs: runs ? [{ runId: 'r-first', agentId: 'agent', streamId: id, startedAt: 1 }] : [], prompts: [] });
const keys = p => [...p.document.querySelectorAll('#chat-log .choice-row button, #chat-log .consent-btns button')].map(b => b.textContent);
const press = async (p, label) => { [...p.document.querySelectorAll('#chat-log button')].find(b => b.textContent === label).onclick(); await p.settle(); };
const answers = p => p.station.asked.filter(a => a.route === '/api/consent/answer').map(a => [a.body.runId, a.body.promptId, a.body.answer, a.body.via]);
const second = async more => { const a = await open(), chat = a.chat('Launch', 'agent'); await a.go(chat); await a.send('pick one'); waiting(a, chat.id, more); says(a, '/api/consent/answer', { ok: true });
  const p = await open({ disk: a.disk, station: a.station, beside: true }); if (p.now().id !== chat.id) await p.go(chat.id); await p.sleep(80); await p.settle(); return { a, p, id: chat.id, runs: a.station.runs.length }; };

(async () => {
  { // a key
    const { p, runs, id } = await second();
    A.eq(keys(p), ['Red', 'Blue', 'Use your judgment'], 'the second window shows the question once, as the card of the run that asks');
    A.eq(p.get('NeedsYou').items().filter(i => i.wsId === id).length, 1, 'one row in NEEDS YOU'); A.eq(p.toasts.filter(t => /question/.test(JSON.stringify(t))), [], 'and no second notice');
    await press(p, 'Red');
    A.eq(answers(p), [['r-first', 'p1', 'Red', 'window']], 'the answer goes to that run, said as another window\'s');
    A.eq(p.station.runs.length, runs, 'and no second run begins');
    A.eq([keys(p), p.get('NeedsYou').items().filter(i => i.wsId === id).length], [[], 0], 'answered: its keys leave, and its row while that run goes on');
    p.station.write(id, 'assistant', 'done, red', { ts: Date.now() }); says(p, '/api/task-briefs', { ok: true, briefs: [] }); over(p, id, false); await p.sleep(5500); await p.settle();
    A.ok(/done, red/.test(p.log()), 'and the reply of that run is read in when it is there: ' + p.log().slice(-200));
  }
  { // the same answer typed in the message box
    const { p, runs } = await second(); await p.type('Green, please'); await p.press('Enter'); await p.settle();
    A.eq([answers(p), p.station.runs.length], [[['r-first', 'p1', 'Green, please', 'window']], runs], 'typed words answer it too');
  }
  { // answered in the window that asked
    const { p, id, runs } = await second(); over(p, id, true); await p.sleep(4300); await p.settle();
    A.eq(keys(p), [], 'answered in the first window: the keys leave here'); A.ok(/no longer waiting on you/i.test(p.log()), 'and the card says it: ' + p.log().slice(-160));
    A.eq([p.station.runs.length, p.get('NeedsYou').items().filter(i => i.kind === 'question').length], [runs, 0], 'nothing is sent, nothing waits');
  }
  { // a question answered in own words
    const { p, id } = await second({ mode: 'conversation', options: [] });
    A.eq(p.document.querySelectorAll('#chat-log .tc-answer').length, 1, 'one box to answer in'); over(p, id, true); await p.sleep(4300); await p.settle();
    A.ok(/No longer waiting on you/.test(p.log()), 'and it lets go too');
  }
  { // the first window went away and its run with it: the question is the chat's again, answered with a message
    const { p, id, runs } = await second(); over(p, id, false); await p.sleep(6500); await p.settle();
    A.eq(keys(p), ['Red', 'Blue', 'use your judgment'], 'the run is over: the question stands as an open one'); await press(p, 'Blue');
    A.eq([p.station.runs.length - runs, answers(p).length], [1, 0], 'and is answered with one new run');
  }
  A.report('question-two-windows');
})().catch(e => { console.error(e); process.exit(1); });
