/* node test/second-window-reply.test.js — THE REPLY COMES TO THE SECOND WINDOW TOO (0.17.0 review, 2026-12-24).

   THE BUG. A run's events go to the window that sent the message. chat.js refreshFromStation reads a reply in quietly, but only
   remotesessions.js called it, for the runs GET /api/remote/recent lists: those a phone started. A second window that opened the chat while
   the first one's run was going stood at the question for good. Two real COMMS pages run here on one station (test/helpers/chat-rig.js);
   that the reader stays on their line in such a read is test/desk-foreign-refresh.test.js. */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');

(async () => {
  const said = p => p.now().history.filter(m => !m.sys).map(m => m.content), PAST = ['hello', 'hi'];
  const asked = (p, route) => p.station.asked.filter(a => a.route === route).length;
  const reads = p => asked(p, '/api/transcript'), looks = p => asked(p, '/api/state/snapshot');
  const later = async p => { await p.sleep(80); await p.ring(4000); await p.ring(600); };   // the look at the station, then the quiet read
  const tick = async p => { p.Chat.reconcileBackgroundAsks(await (await p.station.answer('/api/state/snapshot')).json()); await p.settle(); };   // world.js, every 30 s
  // the first window sends; the second one is opened beside it and stands in the same chat
  const two = async (words = 'write the plan') => {
    const a = await open(), chat = a.chat('Launch', 'agent'); await a.go(chat);
    if (words) await a.send(words);
    a.App.persist();
    const b = await open({ disk: a.disk, station: a.station, beside: true }); if (b.now().id !== chat.id) await b.go(chat.id);
    return { a, b, id: chat.id, run: a.station.runs[0] };
  };

  {
    const { a, b, run } = await two();
    A.eq(said(b), [...PAST, 'write the plan'], 'the second window shows the question while the run is going');
    b.type('half a thought'); await later(b); await later(b);
    let n = reads(b); await later(b);
    A.eq([said(b).length, reads(b) - n], [3, 0], 'nothing to read while it is still going');
    await run.end('here is the plan'); await later(b);
    A.eq(said(b), [...PAST, 'write the plan', 'here is the plan'], 'the finished reply is there by itself, once, under its question');
    A.eq(b.log().split('here is the plan').length - 1, 1, 'and drawn once');
    A.eq([b.box(), b.station.runs.filter(r => r.chat).length], ['half a thought', 1], 'what was being typed stays, and nothing was sent');   // (a run without a chat is the first window's own reading of its reply)
    n = [reads(b), looks(b)]; await later(b); await later(b);
    A.eq([reads(b) - n[0], looks(b) - n[1]], [0, 0], 'then nothing more is asked');
    A.eq(said(a), [...PAST, 'write the plan', 'here is the plan'], 'the first window has it once too');
  }
  { // it ended after the chat was read and before the station was asked what is running
    const a = await open(), chat = a.chat('Launch', 'agent'); await a.go(chat); await a.send('write the plan'); a.App.persist();
    const release = a.station.hold('/api/state/snapshot'), b = await open({ disk: a.disk, station: a.station, beside: true }); if (b.now().id !== chat.id) await b.go(chat.id);
    await a.station.runs[0].end('here is the plan'); await release(); await later(b);
    A.eq(said(b), [...PAST, 'write the plan', 'here is the plan'], 'a run that ended between the two reads is not missed');
  }
  { // the chat stood open in both before the message was sent: the station link's own look every 30 s tells
    const { a, b } = await two(''); await a.send('write the plan'); await tick(b);
    A.eq(said(b), PAST, 'the run is going');
    await a.station.runs[0].end('here is the plan'); await later(b);
    A.eq(said(b), [...PAST, 'write the plan', 'here is the plan'], 'question and reply come together, in order');
  }
  { // the station does not answer for a moment
    const { b, run } = await two(); b.station.refuse.set('/api/state/snapshot', 'dead'); await later(b); await run.end('here is the plan');
    b.station.refuse.clear(); await tick(b); await later(b);
    A.eq(said(b), [...PAST, 'write the plan', 'here is the plan'], 'no answer is no end: the next look tells');
  }
  { // another chat is on screen: nothing is read for the one that was left, and opening it shows the reply
    const { b, id, run } = await two(); await b.go(b.chat('Other', 'mira')); await run.end('here is the plan');
    const n = reads(b); await later(b); A.eq(reads(b) - n, 0, 'nothing is read for a chat that was left');
    await b.go(id); A.eq(said(b), [...PAST, 'write the plan', 'here is the plan'], 'its opening does');
  }
  { // an agent without a desk: its chat ends with "PLACE ITS DESK", which is no question the reply has to wait for
    const { b, id, run } = await two(); b.App.needsWorkstation = () => true; await b.go(b.chat('Other', 'mira')); await b.go(id);
    const desk = () => b.log().split('PLACE ITS DESK').length - 1; A.eq(desk(), 1, 'the step it owes stands in the chat');
    await run.end('here is the plan'); await later(b);
    A.eq([said(b), desk()], [[...PAST, 'write the plan', 'here is the plan'], 1], 'the reply comes, and the step still stands there, once');
    A.ok(b.log().indexOf('here is the plan') < b.log().indexOf('PLACE ITS DESK'), 'under the reply');
    // the same step when the opening's own read draws the chat again; after "later" it stays away until the next opening
    b.station.write(id, 'user', 'from the phone', { ts: Date.now() }); await b.go(b.chat('Third', 'mira')); await b.go(id);
    A.eq([b.log().includes('from the phone'), desk()], [true, 1], 'an opening that finds new messages keeps the step too');
    [...b.document.querySelectorAll('.choice-row button')].find(x => x.textContent === 'later').click(); await b.settle();
    b.station.write(id, 'assistant', 'noted', { ts: Date.now() + 1 }); b.Chat.refreshFromStation(b.now()); await b.sleep(80); await b.ring(600);
    A.eq([b.log().includes('noted'), desk()], [true, 0], '"later" is not asked again by a quiet read');
  }
  { // the second window has a run of its own in that chat
    const { b, run } = await two(); await b.send('and a title'); const own = b.station.runs[1]; await own.line('agent.token', { delta: 'The ' });
    await run.end('here is the plan'); const n = reads(b); await later(b); await b.ring(2000);
    A.eq(reads(b) - n, 0, 'its own run is not disturbed'); A.ok(b.log().includes('The'), 'its reply goes on');
    await own.end('best title'); await b.ring(2000); await b.ring(600);
    const all = said(b), at = w => all.findIndex(x => x.includes(w));
    A.eq([all.filter(x => x === 'here is the plan').length, all.filter(x => x.includes('best title')).length, at('write the plan') < at('here is the plan'), at('and a title') < at('best title')], [1, 1, true, true], 'afterwards both replies are there, once: ' + JSON.stringify(all));
  }
  { // a window's own run is followed by its own events alone
    const p = await open(), chat = p.chat('Launch', 'agent'); await p.go(chat); await p.send('write the plan'); await tick(p);
    let n = [looks(p), reads(p)]; await later(p); A.eq([looks(p) - n[0], reads(p) - n[1]], [0, 0], 'nobody looks after a run of this window');
    await p.station.runs[0].end('here is the plan'); n = reads(p); await tick(p); await later(p);
    A.eq([reads(p) - n, said(p).filter(x => x === 'here is the plan').length], [0, 1], 'and its end is not read a second time');
  }
  /* A FINISHED JOB STANDS AS IT WAS DRAWN (12-25). About two seconds after a job with steps ended in the window that ran it, that window took its
     own run, or a question it had asked and answered itself, for another window's: the chat was read again and drawn again from the station's
     rows, and the steps, the summary and the answered question were gone. */
  const brief = (id, at) => ({ id: 'tb_1', key: 'stream:' + id, streamId: id, agentId: 'agent', status: 'clarifying', updatedAt: at, runId: 'run-1', originalRunId: 'run-1', questions: [{ id: 'q1', text: 'Who is it for?', options: ['Regulars', 'New people'], answer: '' }] });
  const worked = async (opts, during) => {   // a run with a step and a question, watched here from start to end
    const p = await open(opts), chat = p.chat('Launch', 'agent'), answer = p.station.answer; p.briefs = [];
    p.station.answer = (url, init) => String(url).startsWith('/api/task-briefs') ? Promise.resolve(new Response(JSON.stringify({ briefs: p.briefs }))) : answer(url, init);
    await p.go(chat); await p.send('plan a flyer'); const run = p.station.runs[0];
    await run.line('agent.token', { delta: 'Let me look first.' }); await run.line('agent.tool_call', { callId: 'c1', name: 'fs_list', argsSummary: '.' }); await run.line('agent.tool_result', { callId: 'c1', name: 'fs_list', ok: true, isError: false, summary: '2 files' });
    run.messages.push({ role: 'assistant', content: 'Let me look first.', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'fs_list', arguments: '{}' } }] }, { role: 'tool', tool_call_id: 'c1', content: 'a\nb' });
    if (during) await during(p, chat); await run.end('The flyer is planned.');
    const drawn = [...p.document.getElementById('chat-log').children];
    p.stands = () => drawn.every(row => row.isConnected); p.quiet = async () => { for (let i = 0; i < 3; i++) { await later(p); await p.ring(2000); } };
    return p;
  };
  { // its own question, read by the NEEDS YOU list while it stood open and again once it was answered
    const p = await worked({}, async (w, chat) => { w.briefs = [brief(chat.id, 5)]; await w.get('NeedsYou').readQuestions(); await w.ring(600); w.briefs = []; await w.get('NeedsYou').readQuestions(); });
    const n = reads(p); await p.quiet();
    A.eq([p.stands(), reads(p) - n], [true, 0], 'a question asked and answered here never has the chat read again');
  }
  { // the list was read once the run was over: the chat may be read, and nothing in it came from elsewhere
    const p = await worked({}, async (w, chat) => { w.briefs = [brief(chat.id, 5)]; }), id = p.now().id;
    await p.get('NeedsYou').readQuestions(); await p.quiet();
    A.eq([p.stands(), p.log().includes('The flyer is planned.')], [true, true], 'the finished job stands as it was drawn: its steps are not wiped');
    // …and the other side: the same chat is continued in another window
    p.briefs = []; p.App.persist(); const other = await open({ disk: p.disk, station: p.station, beside: true }); if (other.now().id !== id) await other.go(id);
    await other.send('and a title'); await tick(p); await p.station.runs[p.station.runs.length - 1].end('Fresh every morning'); await later(p); await p.ring(2000);
    A.eq(p.log().split('Fresh every morning').length - 1, 1, 'what another window did in this chat is still shown here, once');
    A.ok(p.log().indexOf('The flyer is planned.') < p.log().indexOf('and a title'), 'under the finished job');
  }
  { // what counts as nothing new: a run of this page whose words the station holds, and nothing else
    const T = p => p.get('TurnMerge').ownOnly, p = await open(), u = (content, rowId, run) => ({ role: 'user', content, rowId, sourceRunId: run }), a = (content, rowId, run) => ({ role: 'assistant', content, rowId, sourceRunId: run });
    const shown = [u('one', 1, 'r0'), a('first', 2, 'r0'), u('two', 3, 'r1'), a('done', undefined, 'r1')], read = [u('one', 1, 'r0'), a('first', 2, 'r0'), u('two', 3, 'r1'), a('I look', 4, 'r1'), a('done', 5, 'r1')];
    A.eq([T(p)(shown, read), T(p)(shown, read.slice(2)), T(p)(shown, read.concat(a('from elsewhere', 6, 'r2'))), T(p)(shown, read.slice(0, 4).concat(a('other words', 5, 'r1')))], [true, false, false, false], 'an undo elsewhere, a reply from elsewhere and a reply that ended in other words are all drawn');
  }
  { // the page opened slowly and the module that follows other windows was never started
    const p = await worked({ uninit: true }, async w => { await tick(w); }), n = reads(p); await tick(p); await p.quiet();
    A.eq([p.stands(), reads(p) - n], [true, 0], 'a run of this window is its own even when StarNet opened slowly');
  }
  A.report('second-window-reply');
})().catch(e => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
