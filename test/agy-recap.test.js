/* node test/agy-recap.test.js — what a NEW Antigravity session is told of the conversation so far (0.17 finding B13): the words
   (sidecar/agy/recap.js), the runner over the real child process test/fixtures/fake-agy.js ("what did I say" answers with every message
   its session was sent), and the page's line. Through a real station: test/agy-memory.http.test.js. Zero network, zero model calls. */
'use strict';
const fs = require('fs'), os = require('os'), path = require('path');
const A = require('./_assert.js');
const { recap, lastPass, TEXT_MAX, LAST_MAX, MESSAGE_MAX, CUT } = require('../sidecar/agy/recap.js');
const { makeAgyCrew } = require('../sidecar/agy/crew.js');
const { makeAgyHost } = require('../sidecar/agy/host.js');
const { makeAgyRunner } = require('../sidecar/agy/runner.js');
const Events = require('../shared/events.js');

const user = content => ({ role: 'user', content }), agent = content => ({ role: 'assistant', content });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-recap-'));

(async () => {
  // ---- 1. the words ----
  {
    A.eq(recap({ messages: [{ role: 'system', content: 'persona' }, user('hello')] }), null, 'the first message of a chat goes as it is');
    const told = recap({ messages: [{ role: 'system', content: 'PERSONA' }, user('my word is PELICAN'), Object.assign(agent('Noted.'), { tool_calls: [{ id: 'c' }] }), { role: 'tool', content: 'TOOL RESULT' }, agent('  '),
      user([{ type: 'text', text: 'and a picture' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } }]), agent('Seen.'), user('what is my word?')] });
    A.eq(told.text, 'This is a new session, so here is the conversation it carries on. All of it already happened: do none of it again unless the new message asks for it.'
      + '\n\nUser: my word is PELICAN\n\nYou: Noted.\n\nUser: and a picture\n\nYou: Seen.\n\nThe new message:\n', 'what was written and what was answered, in order; never a system prompt, a tool\'s result or a picture\'s bytes');
    A.eq([told.kept, told.note], [4, ''], 'nothing was left out, so the person is told nothing');
  }
  {
    // it is spent from the person's own plan (Andrew 12-22), so the whole of it stays near 3,000 tokens
    A.eq([TEXT_MAX, LAST_MAX, MESSAGE_MAX], [12000, 5000, 2000], 'the size he asked to keep small');
    const cutAt = (n, c) => t => t.includes(' ' + c.repeat(n * 0.6) + CUT + c.repeat(n * 0.4) + '\n\n');
    const long = recap({ messages: [user('a'.repeat(9000)), agent('b'.repeat(9000)), user('c'.repeat(9000)), agent('d'.repeat(4000)), user('go')] });
    A.ok(cutAt(LAST_MAX, 'c')(long.text) && long.text.includes('\n\nYou: ' + 'd'.repeat(4000) + '\n\n'), 'the last question is cut late, and its answer fits whole');
    A.ok(cutAt(MESSAGE_MAX, 'b')(long.text) && !long.text.includes('aaaa'), 'an older one is cut early, and what no longer fits is left out');
    A.eq(long.note, 'Antigravity starts fresh here: it has the last 3 messages of this chat, not the older ones. Long ones are cut short.', 'the person is told both');
    A.eq(recap({ messages: [user('a'.repeat(6000)), agent('ok'), user('go')] }).note, 'Antigravity starts fresh here: it has this chat, with the long messages cut short.', 'and when only the length was cut');
    A.ok(long.text.length < TEXT_MAX + 500, 'the bound holds: ' + long.text.length);
    // the question an agent asked stands at the end of its answer, and "B" answers that one
    const asks = recap({ messages: [user('two ways?'), agent('Here is the plan. ' + 'x'.repeat(8000) + ' Do you want A or B?'), user('B')] });
    A.ok(/\n\nYou: Here is the plan\. x+ … \(the middle of this message is left out\) … x+ Do you want A or B\?\n\nThe new message:\n$/.test(asks.text), 'a long answer keeps its beginning and the question it ends on');
    const many = [];
    for (let i = 1; i <= 40; i++) many.push(user('question ' + i + ' ' + 'x'.repeat(2000)), agent('answer ' + i));
    const cut = recap({ messages: many.concat(user('and now?')) });
    A.ok(cut.text.length < TEXT_MAX + 1000 && cut.text.includes('You: answer 40') && !/User: question 1 /.test(cut.text), 'the newest messages fit, the oldest do not: ' + cut.text.length);
    A.ok(cut.text.includes('Older messages of this conversation are left out. If you need something from them, say that you do not have it.'), 'the agent is told');
    A.eq([cut.kept, cut.note], [cut.text.split(/\n\n(?:User|You): /).length - 1, 'Antigravity starts fresh here: it has the last ' + cut.kept + ' messages of this chat, not the older ones. Long ones are cut short.'], 'and so is the person, with the true number');
    A.eq(recap({ messages: [user('one'), user('two')], older: true }).note, 'Antigravity starts fresh here: it has the last message of this chat, not the older ones.', 'one message');
    const none = recap({ messages: [user('two')], older: true });
    A.eq([none.kept, none.note, none.text], [0, 'Antigravity starts fresh here: it does not have the earlier messages of this chat.',
      'This is a new session.\n\nOlder messages of this conversation are left out. If you need something from them, say that you do not have it.\n\nThe new message:\n'], 'none fits: neither the agent nor the person is left guessing');
  }
  {   // a goal's pass brings its objective, folder and ledger: of the passes before it, what the last one answered
    const goal = [{ role: 'system', content: 'P' }, user('OBJECTIVE pass 1'), agent('Built the page.'), user('OBJECTIVE pass 2'), agent('Added the form.'), { role: 'tool', content: 'T' }, agent(' '), user('OBJECTIVE pass 3')];
    A.eq(lastPass(goal), [agent('Added the form.'), user('OBJECTIVE pass 3')], 'the last answer and the pass itself, never an earlier prompt');
    A.eq([lastPass([user('OBJECTIVE pass 1')]), lastPass(null)], [[user('OBJECTIVE pass 1')], []], 'the first pass goes as it is');
  }
  {   // how the turn before this one ended: a second go in a new session must know what the first had done
    const last = (...runs) => { const r = recap({ messages: [user('push the site'), user('push the site')], runs }); return /Your last turn did not finish\. ([^\n]*)/.exec(r.text)?.[1] || ''; };
    const agy = (reason, more) => Object.assign({ provider: 'antigravity', reason }, more);
    A.eq(last(agy('interrupted', { closedNote: 'Interrupted: … had already done: git push.' })), 'Interrupted: … had already done: git push.', 'cut off: the station\'s own account of it');
    A.eq(last(agy('error', { error: 'Antigravity stopped: … It had already done: git push.' })), 'Antigravity stopped: … It had already done: git push.', 'failed: why, and what it had done');
    A.eq([last(agy('error')), last(agy('cancelled'))], ['It ended on an error, so part of it may be done.', 'It was stopped, so part of it may be done.'], 'with no account of it, only what is certain');
    A.eq([last(agy('done')), last({ provider: 'openrouter', reason: 'error', error: 'no credit' }, agy('error')), last()], ['', '', ''], 'a turn that finished, one another model had, and no turn say nothing');
    A.eq(last({ provider: 'antigravity', internal: true, reason: 'done' }, agy('cancelled')), 'It was stopped, so part of it may be done.', 'the station\'s own passes are not turns');
  }

  // ---- 2. the runner: once per session, whatever ended the one before ----
  {
    const idle = [];
    const runner = makeAgyRunner({ host: makeAgyHost({ env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot || '', STARNET_AGY_BIN: path.join(__dirname, 'fixtures', 'fake-agy.js') } }),
      setTimer: fn => { const t = { fn }; idle.push(t); return t; }, clearTimer: t => { t.fn = null; } });
    let n = 0;
    const chat = [];   // the station's own copy of the conversation
    const say = async (words, extra) => {
      const events = [];
      chat.push(user(words));
      const res = await runner.run(Object.assign({ agentId: 'nova', runId: 'r' + (++n), messages: chat.slice(), cwd: tmp, fence: { mode: 'ask' }, sessionKey: 'k', streamId: 's', recap: () => ({}), emit: (name, p) => events.push({ name, p }) }, extra || {}));
      const text = events.filter(e => e.name === 'agent.token').map(e => e.p.delta).join('');
      chat.push(agent('Noted.'));   // (its real answer quotes everything it heard)
      return { res, text, told: events.filter(e => e.name === 'agent.compact').map(e => e.p) };
    };
    const fresh = text => text.startsWith('I heard: This is a new session, so here is the conversation it carries on.') && text.includes('\n\nUser: my word is PELICAN\n\n') && text.endsWith('\n\nThe new message:\nwhat did I say');
    try {
      await say('my word is PELICAN');
      A.eq((await say('what did I say')).text, 'I heard: my word is PELICAN | what did I say', 'one session: the new message alone, though the station holds the whole chat');
      idle.filter(t => t.fn).pop().fn();
      A.ok(fresh((await say('what did I say')).text), 'after twenty quiet minutes: a new session, told once');
      A.ok(!/new session.*new session/s.test((await say('and this')).text), 'and not again while it lives');
      A.ok(fresh((await say('what did I say', { fence: { mode: 'host' } })).text), 'a changed access starts one too');
      await new Promise(r => setImmediate(r));   // the run before has left the conversation's queue
      runner.elsewhere('k');
      A.ok(fresh((await say('what did I say', { fence: { mode: 'host' } })).text), 'and so does a turn another model had');
      runner.closeStream('s');
      const quota = await say('quota');
      A.eq(quota.res.failureCode, 'quota_exhausted', 'fixture: the plan is spent, and the message was refused');
      A.ok(/new session/.test((await say('what did I say')).text.split(' | ').pop()), 'a message the agent refused may never have reached its session, so the next one carries it again');
      runner.closeStream('s');
      A.eq((await say('what did I say', { recap: undefined })).text, 'I heard: what did I say', 'a workflow hand-off is told nothing: its instruction is whole');
      runner.closeStream('s');
      A.ok(fresh((await say('what did I say', { recap: () => { throw new Error('the history cannot be read'); } })).text), 'a history that cannot be read costs the station\'s account of it, never the words');
      runner.closeStream('s');
      const long = await say('what did I say', { recap: () => ({ older: true }) });
      A.eq([long.told.length, long.told[0].reason, long.told[0].streamId, long.told[0].kept > 1, /^Antigravity starts fresh here: it has the last \d+ messages/.test(long.told[0].note)], [1, 'new_session', 's', true, true], 'the run says what was left out');
      A.eq(Events.validate ? Events.validate('agent.compact', long.told[0]) : null, Events.validate ? Events.validate('agent.compact', { agentId: 'a', runId: 'r' }) : null, 'in the station\'s own event');
      A.eq((await say('and this')).told, [], 'once');
      let ran = 0, over = false;
      const busy = say('push the site', { onStep: r => { if (r.state === 'done') ran++; } }).then(r => { over = true; return r; });
      for (const end = Date.now() + 20000; ran < 2 && Date.now() < end;) await new Promise(r => setTimeout(r, 20));
      runner.elsewhere('k');
      await new Promise(r => setTimeout(r, 150));
      A.eq([ran, over], [2, false], 'a turn another model has never cuts a job that is running');
      runner.closeAll();
      A.eq((await busy).res.reason, 'cancelled', 'only a stop does');
    } finally { runner.closeAll(); }
  }
  {   // a turn that brings all it needs (a group chat's, a workflow's later step) never adds up in one kept session
    const crew = makeAgyCrew({ fs, path, workspaces: tmp, now: () => 0, respondJson: () => {}, host: makeAgyHost({ env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot || '', STARNET_AGY_BIN: path.join(__dirname, 'fixtures', 'fake-agy.js') } }) });
    try {
      let n = 0;
      const turn = async (words, extra) => (await crew.run(Object.assign({ agentId: 'nova', runId: 'w' + (++n), streamId: 'group-1', messages: [user(words)], emit: () => {} }, extra))).text;
      A.eq([await turn('the chat so far, 1', { wholeTurn: true }), await turn('the chat so far, 1 and 2', { wholeTurn: true }), await turn('what did I say', { wholeTurn: true })].pop(), 'I heard: what did I say', 'each such turn is a session of its own: no copy of the turns before it is paid for again');
      await turn('my word is PELICAN');
      A.eq(await turn('what did I say'), 'I heard: my word is PELICAN | what did I say', 'a private chat keeps its session');
      // a goal: every pass in a session of its own, or an hour of passes piles up at the cost of the person's plan
      const kept = [], pass = async (words, runs) => { kept.push(user(words)); const said = await turn(words, { streamId: 'loop-1', trigger: 'loop', messages: kept.slice(), recap: () => ({ older: true, runs: runs || [] }) }); kept.push(agent('Pass ' + kept.length + ' done.')); return said; };
      await pass('OBJECTIVE one'); await pass('OBJECTIVE two');
      const third = await pass('what did I say, OBJECTIVE three');
      A.ok(!/OBJECTIVE (one|two)/.test(third) && /You: Pass 3 done\./.test(third) && !/Pass 1 done/.test(third) && !/Older messages/.test(third), 'the third pass hears its own prompt and the last answer, nothing of the passes before: ' + third);
      const after = await pass('what did I say, OBJECTIVE four', [{ provider: 'antigravity', reason: 'error', error: 'Antigravity stopped: … It had already done: git push.' }]);
      A.ok(/Your last turn did not finish\. Antigravity stopped: … It had already done: git push\./.test(after), 'and a pass after a failed one knows what that had done: ' + after);
    } finally { crew.shutdown(); }
    A.ok(/wholeTurn: !!\(o\.groupTools \|\| o\.lineHop\)/.test(require('./helpers/source').readSidecarSource()), 'the run host says which turns those are');
  }
  {   // the history row's own words: they fit its room and still name what ran
    const runner = makeAgyRunner({ host: makeAgyHost({ env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot || '', STARNET_AGY_BIN: path.join(__dirname, 'fixtures', 'fake-agy.js') } }) });
    try {
      const res = await runner.run({ agentId: 'nova', runId: 'rf', messages: [user('break halfway')], cwd: tmp, fence: { mode: 'ask' }, sessionKey: 'f', emit: () => {} });
      A.ok(res.rowError.length <= 240 && /It had already done: node charge-invoice\.js\. Trying again may repeat that\.$/.test(res.rowError), 'a failed run\'s row says what it had done: ' + res.rowError);
    } finally { runner.closeAll(); }
  }

  // ---- 3. the page: the sentence is kept in the chat it is about ----
  {
    const lines = [], saved = [];
    const here = { id: 's1', history: [user('hi')] }, other = { id: 's2', history: [] };
    global.Workstreams = { get: id => [here, other].find(w => w.id === id) || null, activeId: () => 's1' };
    global.App = { persist: () => saved.push(1) };
    global.Chat = { localLine: t => lines.push(t) };
    const Card = require('../frontend/app/agycard.js');
    const note = 'Antigravity starts fresh here: it has the last 4 messages of this chat, not the older ones.';
    Card.startsAfresh({ reason: 'new_session', streamId: 's1', note });
    Card.startsAfresh({ reason: 'new_session', streamId: 's2', note });
    A.eq([lines, here.history[1].content, here.history[1].sys, other.history.length, saved.length], [[note], note, true, 1, 2], 'on screen where it is open, and saved in either chat');
    for (const p of [null, { reason: 'overflow', streamId: 's1', note }, { reason: 'new_session', streamId: 's1' }, { reason: 'new_session', streamId: 'gone', note }]) Card.startsAfresh(p);
    A.eq([lines.length, here.history.length], [1, 2], 'nothing for StarNet\'s own folding of a chat, or a chat that is not here');
    delete global.Workstreams; delete global.App; delete global.Chat;
  }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { /* a temp folder */ }
  A.report('agy-recap');
})().catch(error => { console.error(error.stack || error); process.exitCode = 1; });
