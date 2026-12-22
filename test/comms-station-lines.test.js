/* node test/comms-station-lines.test.js — WHAT THE STATION SAYS IS NEVER PUT IN YOUR MOUTH.

   Two lines of a finished run told a story nobody could prove (release review 12-21). "RUN COMPLETE · 3.1s · 1.5s waiting on
   you" stood under a run that never asked anything: every second the page could not account for was counted as yours. And a
   run that ended before reading two notes said so in a line that wore the mark of your own notes, so the chat showed it as
   something you had typed, and the next run was told the same.

   Only a question that really waited counts, for as long as it waited. The station's own lines are SYSTEM lines: while the
   run is on screen, after a switch, after StarNet is reopened, and in chats saved before this. The lines come from the real
   loop, the real steer buffer and the real background-process notice; the page is the real one (test/helpers/chat-rig.js). */
'use strict';
const A = require('./_assert.js');
const { open, settle } = require('./helpers/chat-rig.js');
const { steeredLoop } = require('./helpers/steer-run.js');
const { exitNoticeText } = require('../sidecar/shellbg.js');

const NOTICE = '2 steering notes arrived as this run was ending and were NOT applied — send them as a new message.';
const last = p => p.station.runs.filter(r => r.chat).pop();
// the finished run's own line, and the first line of its fold
const footer = p => [...p.document.querySelectorAll('#chat-log .comms-presence.resolved')].pop().querySelector('.cp-sum').textContent;
const lead = p => [...p.document.querySelectorAll('#chat-log .rt-run-head')].pop().textContent;
const words = p => p.lines().map(l => l.replace(/\d+:\d\d [AP]M/, ' ').replace('⧉', ''));
// the real loop answers this run "Here is the report." and is sent these notes on the way (unread: too late for it to read
// them). The page gets the loop's own wire, the station keeps the loop's own messages.
async function answer(run, notes, unread) {
  const out = await steeredLoop({ writer: run.writer, messages: run.messages, runId: run.id, agentId: run.agent,
    notes: notes.map(text => ({ text })), steer: unread ? () => [] : undefined, reply: 'Here is the report.' });
  for (const e of out.events) await run.line(e.name, e.payload);
  run.messages = out.result.messages; await run.end(); await settle();
}

(async () => {
  /* ---- only a real question is time spent waiting on you ---- */
  {
    const p = await open(); await p.go(p.chat('Report', 'mira'));
    await p.send('what is new');
    p.pass(3000); last(p).record = { durationMs: 7000 };   // a slow model: the station's own record is 4 s longer than what the page saw
    await last(p).end('Nothing much.'); await settle();
    A.ok(/^■ RUN COMPLETE · 3\.\ds$/.test(footer(p)), 'a run that asked nothing says its time and no more: ' + footer(p));
    A.ok(!/waiting/.test(lead(p)), 'and so does the line inside it: ' + lead(p));

    await p.send('look at the folder');
    const run = last(p);
    await run.line('permission.prompt', { promptId: 'p1', tool: 'shell.exec', argsSummary: '{"cmd":"dir"}' });
    p.pass(5000);
    [...p.document.querySelectorAll('#chat-log .consent-btn')].find(b => b.textContent === 'Approve once').click(); await settle();
    p.pass(2000); run.record = { durationMs: 11000 };
    await run.end('It is empty.'); await settle();
    A.ok(/^■ RUN COMPLETE · 2\.\ds · 5\.\ds waiting on you$/.test(footer(p)), 'a run that asked says how long the question waited, and nothing else counts as you: ' + footer(p));
    A.ok(/ · 2\.\ds · 5\.\ds waiting on you/.test(lead(p)), 'the line inside it says the same: ' + lead(p));
    A.eq(p.errors, [], 'nothing threw');
  }

  /* ---- notes the run never read: the station says so ---- */
  {
    let p = await open(); const other = p.chat('Shopping', 'finn'), w = p.chat('Report', 'mira');
    await p.go(w); await p.send('write the report');
    await answer(last(p), ['in French', 'and shorter'], true);
    const told = ['COMMANDER write the report', 'MIRA Here is the report.', 'SYSTEM' + NOTICE], of = () => words(p).filter(l => told.includes(l) || /steering note|MID-RUN/.test(l));
    A.eq(of(), told, 'the reply is the reply, and the notice under it is the station\'s');
    await p.go(other); await p.go(w);
    A.eq(of(), told, 'it is the station\'s after a switch');
    p = await p.reopen(); await p.go(w.id);
    A.eq(of(), told, 'and after StarNet is opened again');
    await p.send('and now a summary');
    const sent = last(p).body.messages.map(m => m.role + ':' + m.content);
    A.ok(sent.includes('assistant:Here is the report.') && !sent.some(m => /steering note/.test(m)), 'the next run gets the reply and is not told you said it: ' + JSON.stringify(sent.slice(-3)));
    A.eq(p.errors, [], 'nothing threw');
  }

  /* ---- …but a message you typed here goes by itself when the run never read it: nobody is told to send it again ---- */
  for (const [how, notes, left, late] of [
    ['yours alone', ['in French please'], []],
    ['its answer still on the way when the run ends', ['in French please'], [], true],
    ['yours and one from elsewhere', ['in French please', 'from the phone'], ['SYSTEM1 steering note arrived as this run was ending and was NOT applied — send it as a new message.']],
    ['yours and two from elsewhere', ['in French please', 'from the phone', 'and again'], ['SYSTEM' + NOTICE]]
  ]) {
    let p = await open(); const w = p.chat('Report', 'mira'); await p.go(w);
    await p.send('write the report'); const run = last(p), free = late && p.station.hold('/api/run/steer');
    await p.send('in French please');
    await answer(run, notes, true); if (free) await free(); await settle();
    const typed = () => p.station.runs.filter(r => r.chat && r.said === 'in French please').length, told = () => words(p).filter(l => /steering note/.test(l));
    A.eq([typed(), p.box(), told()], [1, '', left], how + ': it has gone as the next message, once, and the line speaks of the others only');
    await last(p).end('Voici.'); p = await p.reopen(); await p.go(w.id);
    A.eq([told(), words(p).filter(l => l === 'COMMANDER in French please').length], [left, 1], how + ': the same after StarNet is opened again');
    A.eq(p.errors, [], 'nothing threw');
  }

  /* ---- a background process ended while the agent worked: the station told the agent, you did not ---- */
  {
    let p = await open(); const w = p.chat('Build', 'mira');
    await p.go(w); await p.send('start the server');
    const note = exitNoticeText({ bgId: 'bg1', cmd: 'npm run dev', exitCode: 1, ms: 12000, tail: 'port in use' });
    await answer(last(p), [note, 'use port 4000']);
    const said = 'SYSTEM' + note.replace('[harness] ', ''), mine = 'COMMANDER · MID-RUN use port 4000', notes = () => words(p).filter(l => /Background process|MID-RUN/.test(l));
    A.eq(notes(), [said, mine], 'the exit is the station\'s line, and your own note is still yours');
    p = await p.reopen(); await p.go(w.id);
    A.eq(notes(), [said, mine], 'after StarNet is opened again too');
    A.eq(p.errors, [], 'nothing threw');
  }

  /* ---- chats saved before this ---- */
  {
    const p = await open(), w = p.chat('Old', 'mira'), ts = Date.now() - 60000, one = '1 steering note arrived as this run was ending and was NOT applied — send it as a new message.';
    w.history.push({ role: 'user', content: 'write the report', ts },
      { role: 'assistant', content: 'On it.\n[steering] use the blue folder\nHere is the report.\n[steering] ' + NOTICE + '\n', ts: ts + 1 },
      { role: 'user', content: 'again', ts: ts + 2 }, { role: 'assistant', content: 'The model stopped answering.', error: true, ts: ts + 3 },
      { role: 'system', sys: true, steerEcho: true, content: '[steering] ' + one, sourceRunId: 'run-old', ts: ts + 4 });
    await p.go(w);
    A.eq(words(p).filter(l => /report|folder|steering note/.test(l)), ['COMMANDER write the report', 'COMMANDER · MID-RUN use the blue folder', 'MIRA Here is the report.', 'SYSTEM' + NOTICE, 'SYSTEM' + one],
      'an old notice reads as the station\'s wherever it was kept, and your old note as yours');
    await p.send('once more');
    const sent = last(p).body.messages.map(m => m.role + ':' + m.content);
    A.ok(sent.includes('user:[steering] use the blue folder') && !sent.some(m => /steering notes? arrived/.test(m)), 'your old note still reaches the next run, the notice does not: ' + JSON.stringify(sent));
    A.eq(p.errors, [], 'nothing threw');
  }

  A.report('comms-station-lines.test');
})().catch(e => { console.log('FAIL: comms-station-lines.test threw — ' + (e && e.stack || e)); process.exit(1); });
