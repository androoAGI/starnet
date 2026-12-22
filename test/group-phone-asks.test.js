/* node test/group-phone-asks.test.js — a GROUP agent's approval or question reaches the phone (0.17 review F3, 2026-12-22).

   The phone's list of open asks (sidecar/remote/approvals.js) was filled by desk runs and channel runs only. A group run asks
   through its own waiter (group-sessions.js), so its approval expired after five minutes and its question held the whole group
   while the phone said nothing waited. Both are listed now, answered through the group's own finisher, and gone however they
   end. The real coordinator and the real registry; only the runner is injected.
     A. an approval: listed, answered once from the phone; "this task" is applied as once (the group card offers no more);
     B. it leaves the phone when it is answered at the desk, times out, or the turn is stopped;
     C. a question: listed with its choices, answered from the phone, the turn goes on with that answer; gone when it is
        answered at the desk, its group is deleted, or its agent leaves;
     D. a question that outlives a restart is listed again and still answerable;
     E. a phone answer the group cannot take leaves the question on the phone;
     F. the station hands the coordinator that registry. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { makeGroupSessions } = require('../sidecar/group-sessions.js');
const { makeApprovals } = require('../sidecar/remote/approvals.js');
const { readSidecarSource } = require('./helpers/source.js');

async function until(fn) { for (let n = 0; n < 300; n++) { if (await fn()) return true; await new Promise(r => setTimeout(r, 10)); } return false; }

(async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'group-phone-'));
  let seq = 0, skew = 0, execute, diskFull = false;
  const disk = new Proxy(fs, { get: (t, k) => (diskFull && /^(write|open|rename)/.test(String(k)) ? () => { throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); } : t[k]) });
  const events = [];
  const deps = reg => ({ fs: disk, path, root, now: () => Date.now() + skew, id: () => 'id' + (++seq), log: () => {}, freezeCommitted: true,
    roster: () => [{ id: 'agent', name: 'ULTRON' }, { id: 'nova', name: 'NOVA' }],
    execute: async o => { o.emit('agent.run.start', { runId: o.runId }); return execute(o); },
    readFile: async () => ({}), decodeFile: f => ({ text: '', hash: f.hash }), uploadFile: () => ({}),
    openAsk: row => reg.add(Object.assign({ surface: 'desk', exactCommand: row.tool !== 'brief.ask' }, row)) });
  const registry = () => makeApprovals({ now: () => Date.now(), onChange: (kind, row) => events.push(kind + ':' + row.promptId) });
  let phone = registry(), api = makeGroupSessions(deps(phone));
  await api.ready;
  const answers = [];
  const asksFirst = async o => { const a = await o.prompt({ tool: 'fs.write', scope: 'write', argsSummary: '{"path":"notes.md"}' }); answers.push(a); return { reason: 'done', messages: [{ role: 'assistant', content: 'done' }] }; };
  const group = async () => { const g = await api.create({ members: ['agent', 'nova'] }); await api.send(g.id, { key: 'k' + (++seq), text: '@ULTRON write the notes' }); return g; };
  const listed = n => until(() => phone.list().length === n);

  // A. an approval, answered from the phone
  execute = asksFirst;
  let g = await group();
  A.ok(await listed(1), 'a group approval is on the phone');
  let row = phone.list()[0] || {};
  A.eq([row.kind, row.agentId, row.tool, row.scope, row.argsSummary], ['approval', 'agent', 'fs.write', 'write', '{"path":"notes.md"}'], 'with who asks and what for');
  A.eq(phone.answer(row.runId, row.promptId, 'always').ok, false, 'a phone still cannot give a standing answer');
  A.eq(phone.answer(row.runId, row.promptId, 'session'), { ok: true, decision: 'once' }, '"this task" is applied, and said, as once: a group card offers nothing longer');
  await api.idle(g.id);
  A.eq([answers.at(-1), phone.size()], ['once', 0], 'the run got the phone\'s answer and nothing is left waiting');
  A.ok((await api.get(g.id)).turns.some(t => t.agentId === 'agent' && t.state === 'completed'), 'and the turn finished');
  g = await group(); await listed(1); row = phone.list()[0] || {};
  phone.answer(row.runId, row.promptId, 'deny'); await api.idle(g.id);
  A.eq(answers.at(-1), 'deny', 'Deny is a deny');

  // B. every other end takes it off the phone
  g = await group(); await listed(1); row = phone.list()[0] || {};
  await api.answer(g.id, { promptId: row.promptId, decision: 'once' });
  A.eq(phone.size(), 0, 'answered at the desk: gone from the phone');
  A.eq(phone.answer(row.runId, row.promptId, 'deny').ok, false, 'and a late tap changes nothing');
  await api.idle(g.id);
  g = await group(); await listed(1); row = phone.list()[0] || {};
  skew = 300001;   // the five minutes are over before the timer says so
  phone.answer(row.runId, row.promptId, 'once'); await api.idle(g.id); skew = 0;
  A.eq([answers.at(-1), phone.size()], ['timeout', 0], 'an approval past its time is not approved from a phone either');
  g = await group(); await listed(1);
  await api.control(g.id, { action: 'stop-all' }); await api.idle(g.id);
  A.eq([answers.at(-1), phone.size()], ['cancelled', 0], 'stopped: withdrawn from the phone');

  // C. a question
  const got = [];
  execute = async o => { got.push(await o.askCommander({ question: 'Short or long?', options: ['Short', 'Long'], recommended: 'Short', reason: 'The length changes the plan' })); return { reason: 'done', messages: [{ role: 'assistant', content: 'ok' }] }; };
  g = await group();
  A.ok(await listed(1), 'a group question is on the phone');
  row = phone.list()[0] || {};
  const q = JSON.parse(row.argsSummary || '{}');
  A.eq([row.kind, row.agentId, q.question, q.options, q.recommended], ['question', 'agent', 'Short or long?', ['Short', 'Long'], 'Short'], 'with its choices, in the form the phone draws');
  A.eq(phone.reply(row.runId, row.promptId, 'Long').ok, true, 'answered from the phone');
  await until(() => got.length === 1); await api.idle(g.id);
  A.eq([got[0], phone.size()], [{ answered: true, text: 'Long' }, 0], 'the same turn goes on with that answer');
  A.ok((await api.get(g.id)).messages.some(m => m.author === 'user' && m.content === 'Long'), 'and the group shows it as yours');
  g = await group(); await listed(1); row = phone.list()[0] || {};
  await api.answerQuestion(g.id, { questionId: row.promptId, text: 'Short' });
  A.eq(phone.size(), 0, 'answered at the desk: gone from the phone');
  await api.idle(g.id);
  g = await group(); await listed(1);
  await api.control(g.id, { action: 'delete' });
  A.eq(phone.size(), 0, 'its group deleted: gone from the phone');
  g = await group(); await listed(1);
  await api.dropAgent('agent');
  A.eq(phone.size(), 0, 'its agent left the crew: gone from the phone');
  await api.idle(g.id);

  // D. a restart: the question is saved, so it is asked again on the phone
  g = await group(); await listed(1);
  const before = (await api.get(g.id)).questions.find(x => x.state === 'pending');
  await api.close();
  phone = registry(); api = makeGroupSessions(deps(phone)); await api.ready;
  row = phone.list()[0] || {};
  A.eq([phone.size(), row.promptId, row.kind], [1, before.id, 'question'], 'after a restart the waiting question is on the phone again');

  // E. an answer the group cannot take keeps the question waiting, and listed
  diskFull = true;
  A.eq([phone.reply(row.runId, row.promptId, 'Short').ok, phone.size()], [true, 0], 'fixture: the phone\'s answer is taken while nothing can be saved');
  A.ok(await listed(1), 'the group could not save it, so the question is on the phone again');
  A.eq((await api.get(g.id)).questions.find(x => x.id === before.id).state, 'pending', 'and still waits at the desk too');
  diskFull = false;
  row = phone.list()[0] || {};
  const went = [];
  execute = async o => { went.push(o.t.request); return { reason: 'done', messages: [{ role: 'assistant', content: 'ok' }] }; };
  phone.reply(row.runId, row.promptId, 'Short');
  A.ok(await until(async () => (await api.get(g.id)).questions.find(x => x.id === before.id).state === 'answered'), 'answered after the restart');
  await api.idle(g.id);
  A.eq(phone.list().filter(r => r.promptId === before.id), [], 'and gone');
  A.ok(went.length === 1 && /The Commander answered "Short"/.test(went[0]), 'and the group continues in a new turn with it: ' + went);
  const opened = events.filter(e => e.startsWith('opened')).map(e => e.slice(7)), shut = events.filter(e => e.startsWith('closed')).map(e => e.slice(7));
  A.eq(opened.filter(id => !shut.includes(id) && id !== before.id && !phone.list().some(r => r.promptId === id)), [], 'every ask a phone was told of, it was told the end of');
  await api.close();
  fs.rmSync(root, { recursive: true, force: true });

  // F. the station's own wiring
  const src = readSidecarSource(), at = src.indexOf('makeGroupSessions({'), wiring = src.slice(at, src.indexOf('execute: async ({ g, t, ctx', at));
  A.ok(/openAsk: row => remoteApprovals\.add\(/.test(wiring), 'the station hands the group coordinator the phone\'s registry');
  A.report('group-phone-asks');
})().catch(e => { console.error('FAIL:', e); process.exit(1); });
