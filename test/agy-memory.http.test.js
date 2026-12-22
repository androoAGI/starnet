'use strict';
/* node test/agy-memory.http.test.js — what an Antigravity agent knows of its chat once its own session has ended (0.17 finding B13), through
   one REAL sidecar and test/fixtures/fake-agy.js, whose "what did I say" answers with every message its session was sent. A local mock plays
   another model. Zero network, zero real model calls.

   The whole chat was still on the screen and the agent answered as if nobody had ever spoken. Now the first message of a new session carries
   the recent conversation, once: after a restart, a changed purpose, a turn another model answered, a job that failed (with what that job
   had already done). A chat too long to hand over says so to the agent, and the run says it for the person. */
const A = require('./_assert.js');
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const { once } = require('node:events');
const { SidecarFixture } = require('./helpers/sidecar-fixture.js');
const Reg = require('../frontend/app/provider-registry.js');
const { makeTranscriptStore } = require('../sidecar/transcriptstore.js');
const { makeSegmentedTranscriptIo } = require('../sidecar/transcript-history.js');

const ASK = 'what did I say';
const count = (text, words) => text.split(words).length - 1;
const mock = http.createServer((req, res) => {
  if (!req.url.includes('/chat/completions')) { res.setHeader('Content-Type', 'application/json'); return res.end(JSON.stringify({ data: [{ id: 'test/model', context_length: 128000, pricing: { prompt: '0', completion: '0' }, supported_parameters: ['tools'] }] })); }
  req.resume(); res.writeHead(200, { 'Content-Type': 'text/event-stream' });
  res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'Noted by the other model.' } }] }) + '\n\n');
  res.end('data: ' + JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 5, total_tokens: 10 } }) + '\n\ndata: [DONE]\n\n');
});

(async () => {
  mock.listen(0, '127.0.0.1'); await once(mock, 'listening');
  const env = {};
  for (const profile of Reg.listProviderProfiles({ public: false })) for (const name of [...(profile.keyEnv || []), ...(profile.baseUrlEnv || [])]) for (const pre of ['', 'STARNET_', 'SKYNET_']) env[pre + name] = '';
  const both = (name, value) => { env['STARNET_' + name] = value; env['SKYNET_' + name] = value; };
  both('OPENROUTER_BASE', 'http://127.0.0.1:' + mock.address().port + '/api/v1'); both('OPENROUTER_KEY', 'sk-or-v1-agy-memory-fixture'); both('DEFAULT_MODEL', 'test/model');
  for (const off of ['CRON_ENABLED', 'AUX_BUDGET', 'SKILL_REVIEW', 'SKILL_CURATOR', 'QUEST_REFRESH', 'REFLECT', 'EDGE_TTS']) both(off, '0');
  both('LOOP_TICK_MS', '5000');
  const fx = SidecarFixture.create({ prefix: 'agy-memory-', env });
  fx.env.STARNET_AGY_BIN = path.join(__dirname, 'fixtures', 'fake-agy.js');
  const say = async (stream, words, more) => {
    const res = await fx.request('/api/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.assign({ provider: 'antigravity', model: 'gemini-4-neon-high', agentId: 'nova',
      isTask: true, reflect: false, streamId: stream, messages: [{ role: 'system', content: 'PERSONA the agent must never be sent' }, { role: 'user', content: words }] }, more)) });
    const events = (await res.text()).split('\n').filter(Boolean).map(l => JSON.parse(l));
    return { events, text: events.filter(e => e.name === 'agent.token').map(e => e.payload.delta).join(''), told: events.filter(e => e.name === 'agent.compact').map(e => e.payload) };
  };
  const crew = role => fx.json('POST', '/api/roster', { agents: [{ agentId: 'agent', name: 'Lead', role, provider: 'antigravity', model: 'gemini-4-neon-high' }, { agentId: 'nova', name: 'Nova', provider: 'antigravity', model: 'gemini-4-neon-high' }], updatedAt: Date.now() });
  try {
    // a long chat, as the station kept it: 130 exchanges, the first of them out of reach of any window
    let clock = Date.now() - 1e6;
    const store = makeTranscriptStore({ io: makeSegmentedTranscriptIo({ fs, path, root: path.join(fx.workspace, 'transcript-history-v2'), legacyFiles: [] }), clock: { now: () => ++clock } });
    for (let i = 1; i <= 130; i++) for (const role of ['user', 'assistant']) store.appendStrict({ streamId: 's-long', agentId: 'nova', role, content: (role === 'user' ? 'QUESTION_' : 'ANSWER_') + i + ' of the long chat', sourceRunId: 'old-run-' + i });

    await fx.start();
    A.eq((await crew('ships the site')).status, 200, 'fixture: the crew');

    // ---- one session: the agent's own memory, nothing repeated ----
    await say('s-word', 'my word is PELICAN');
    let r = await say('s-word', ASK);
    A.eq(r.text, 'I heard: my word is PELICAN | ' + ASK, 'while its session lives the agent is sent the new message alone');

    // ---- a restart ----
    await say('s-fail', 'break halfway');
    await say('s-lead', 'my word is HERON', { agentId: 'agent' });
    await fx.restart();
    r = await say('s-word', ASK);
    A.ok(/^I heard: This is a new session, so here is the conversation it carries on\. All of it already happened: do none of it again/.test(r.text) && r.text.includes('\n\nUser: my word is PELICAN\n\nYou: agy heard: my word is PELICAN'), 'after a restart it has the conversation: ' + r.text.slice(0, 700));
    A.ok(r.text.endsWith('\n\nThe new message:\n' + ASK), 'above the new message');
    A.eq([/PERSONA/.test(r.text), r.told], [false, []], 'never a system prompt, and nothing to tell the person: nothing was left out');
    r = await say('s-word', ASK);
    A.eq([count(r.text, 'This is a new session'), r.text.endsWith(' | ' + ASK)], [1, true], 'once: the next message goes alone again');

    // ---- a job that failed after acting: a second go, in a new session, knows what the first had done ----
    r = await say('s-fail', ASK);
    A.ok(/User: break halfway\n\nYour last turn did not finish\. Antigravity stopped: its program closed[^\n]*It had already done: node charge-invoice\.js\. Trying again may repeat that\.\n\nThe new message:\n/.test(r.text), 'it is told how its last turn ended and what had run: ' + r.text.slice(0, 700));

    // ---- a changed purpose starts the Overseer's session anew ----
    r = await say('s-lead', ASK, { agentId: 'agent' });
    A.ok(count(r.text, 'my word is HERON') >= 1, 'fixture: the Overseer has its chat after the restart');
    await crew('answers customers');
    r = await say('s-lead', ASK, { agentId: 'agent' });
    A.eq([r.text.startsWith('I heard: This is a new session'), r.text.includes('User: my word is HERON'), r.text.endsWith('\n\nThe new message:\n' + ASK)], [true, true, true], 'a new purpose, a new session, the same conversation: ' + r.text.slice(0, 500));

    // ---- a turn another model answered in between ----
    r = await say('s-word', 'the code is OSPREY', { provider: 'openrouter', model: 'test/model', isTask: false });
    A.eq(r.text, 'Noted by the other model.', 'fixture: another model has that turn');
    r = await say('s-word', ASK);
    A.ok(r.text.includes('User: the code is OSPREY\n\nYou: Noted by the other model.') && r.text.includes('User: my word is PELICAN'), 'back on Antigravity it has that turn too: ' + r.text.slice(0, 900));

    // ---- a chat too long to hand over whole ----
    r = await say('s-long', ASK);
    const note = r.told[0] || {};
    A.eq([r.told.length, note.reason, note.streamId], [1, 'new_session', 's-long'], 'the run says a new session was not given the whole chat: ' + JSON.stringify(r.told));
    A.eq(note.note, 'Antigravity starts fresh here: it has the last ' + note.kept + ' messages of this chat, not the older ones.', 'in one plain sentence for the person');
    A.eq([count(r.text, '\n\nUser: ') + count(r.text, '\n\nYou: '), r.text.includes('ANSWER_130 of the long chat'), r.text.includes('QUESTION_1 of the long chat')], [note.kept, true, false], 'and the number is what it was sent, the newest');
    A.ok(r.text.includes('\n\nOlder messages of this conversation are left out. If you need something from them, say that you do not have it.\n\n'), 'the agent is told too');
    A.eq((await say('s-long', ASK)).told, [], 'said once per session');

    // ---- a goal: each pass brings its whole job, so each has a session of its own (they added up in one, at the cost of the person's plan) ----
    const made = await fx.json('POST', '/api/loops', { name: 'goal', objective: ASK + ' GOAL_WORD', agentId: 'nova', provider: 'antigravity', model: 'gemini-4-neon-high', queueCap: 5, exitOn: 'never' });
    A.eq(made.status, 200, 'fixture: a goal for an Antigravity agent: ' + JSON.stringify(made.body).slice(0, 300));
    const id = made.body.loop.id, answers = async () => ((await fx.json('GET', '/api/transcript?stream=loop-' + id + '&agent=nova&limit=40')).body.turns || []).filter(t => t.role === 'assistant').map(t => String(t.content));
    let passes = [];
    for (const end = Date.now() + 60000; passes.length < 3 && Date.now() < end;) { await new Promise(ok => setTimeout(ok, 500)); passes = await answers(); }
    await fx.json('POST', '/api/loops/control', { id, action: 'pause' });
    A.ok(passes.length >= 3 && /^agy heard: what did I say GOAL_WORD/.test(passes[0]), 'the first pass goes as it is: ' + passes.length + ' ' + String(passes[0]).slice(0, 200));
    for (const n of [1, 2]) A.ok(passes[n] && /^agy heard: This is a new session/.test(passes[n]) && passes[n].includes('\n\nYou: agy heard: ') && !passes[n].includes('\n\nUser: '), 'pass ' + (n + 1) + ' hears the last answer and its own job, never the prompts of the passes before: ' + String(passes[n]).slice(0, 600));
  } catch (e) { e.message += '\n' + fx.output().slice(-3000); throw e; }
  finally { await fx.dispose(); mock.closeAllConnections(); mock.close(); }
  A.report('agy-memory.http');
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
