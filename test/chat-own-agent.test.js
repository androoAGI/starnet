/* node test/chat-own-agent.test.js — A CHAT SPEAKS WITH ITS OWN AGENT, WHICHEVER DOOR OPENED IT (12-24).

   A job started from the task library while a chat of another agent was open made a chat of the lead, and its record said the lead did it. The
   request that left carried the other agent's instructions and model ("You are ATLAS …"), and so did every later message in that chat. The same
   happened with /resume. The real COMMS page and app.js's own launchRecipe; what is checked is the request the station receives. */
'use strict';
const A = require('./_assert.js');
const Rig = require('./helpers/chat-rig.js');

const CREW = [
  { id: 'agent', name: 'NOVA', color: '#ffd34a', systemPrompt: 'You are NOVA.', model: 'model-of-nova' },
  { id: 'mira', name: 'MIRA', color: '#8fd3ff', systemPrompt: 'You are MIRA.', model: 'model-of-mira' },
  { id: 'finn', name: 'FINN', color: '#b0ffa0', systemPrompt: 'You are FINN.', model: 'model-of-finn' }
];
// who a request is from: the agent it is filed under, the instructions it carries and the model it asks for
const from = run => [run.agent, String((run.body.system || (run.body.messages.find(m => m.role === 'system') || {}).content) || '').split('\n')[0].slice(0, 13), run.body.model];
const NOVA = ['agent', 'You are NOVA.', 'model-of-nova'], MIRA = ['mira', 'You are MIRA.', 'model-of-mira'];

(async () => {
  for (const other of ['mira', 'finn']) {
    const p = await Rig.open({ crew: CREW }), { station } = p;
    p.ctx.Recipes = { fillTask: r => r.task };
    await p.go(p.chat('Budget', other));
    A.eq(p.App.launchRecipe({ id: 'r1', name: 'Research a question', task: 'Research the harbour prices.' }, {}, { direct: true }), true, 'the job starts');
    await p.settle();
    A.eq([station.runs.length, p.now().title], [1, 'Research a question'], 'in a chat of its own');
    A.eq(from(station.runs[0]), NOVA, 'and it is the lead\'s in every part, though a chat of ' + other + ' was open');
    await station.runs[0].end('Done.');
    await p.send('And for next week?');
    A.eq(from(station.runs.find(r => /next week/.test(r.said))), NOVA, 'the next message in that chat too');
    A.eq(p.focused, 'agent', 'and the page shows whose chat it is');
  }
  {
    const p = await Rig.open({ crew: CREW }), { station } = p;
    p.chat('Notes', 'mira'); await p.go(p.chat('Budget', 'finn'));
    await p.send('/resume Notes'); A.eq(p.now().title, 'Notes', 'setup: /resume opened the chat');
    await p.send('Go on.');
    A.eq(from(station.runs[0]), MIRA, 'a chat opened by /resume speaks with its own agent');
  }
  A.report('chat-own-agent');
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
