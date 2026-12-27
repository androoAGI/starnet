/* node test/old-try-again.test.js: the Try again of an old failure is gone once the next message runs (12-23).
   It re-runs the LAST message, so after a later success a press on it did the finished work a second time.
   The real COMMS page (test/helpers/chat-rig.js): the button is pressed, and what is checked is what reaches the station. */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');
const AGAIN = '↻ Try again', DOOR = '▸ OPEN AI & MODELS';

(async () => {
  const buttons = p => [...p.document.querySelectorAll('.choice')].map(b => b.textContent).filter(t => t === AGAIN || t === DOOR);
  const runs = p => p.station.runs.filter(r => r.chat);   // the page's own small asks (a title) are none of them
  const fail = async (p, run, message) => { await run.line('agent.run.error', { message }); await run.end('', 'error'); await p.settle(); };

  const p = await open(), chat = p.chat('Budget', 'agent'); await p.go(chat);
  await p.send('count the invoices'); await fail(p, runs(p)[0], 'HTTP 503 upstream unavailable');
  A.eq(buttons(p), [AGAIN], 'a failed reply offers Try again');
  await p.send('count the letters');
  A.eq(buttons(p), [], 'the next message runs: the old offer is gone');
  await runs(p)[1].end('There are 12 letters.'); await p.settle();
  A.eq([buttons(p), runs(p).length], [[], 2], 'and stays gone after it went well');

  // the failure that is the last thing in the chat still has its button, and it runs that message
  await p.send('count the stamps'); await fail(p, runs(p)[2], 'HTTP 503 upstream unavailable');
  [...p.document.querySelectorAll('.choice')].find(b => b.textContent === AGAIN).click(); await p.settle();
  A.eq([runs(p).length, runs(p)[3].said, buttons(p)], [4, 'count the stamps', []], 'Try again runs the message that failed');
  await runs(p)[3].end('There are 3 stamps.'); await p.settle();

  // a button that opens the place where the fault is fixed re-runs nothing: it stays under its reply
  await p.send('count the coins'); await fail(p, runs(p)[4], 'HTTP 401 invalid api key');
  await p.send('hello again'); await runs(p)[5].end('Hello.'); await p.settle();
  A.eq(buttons(p), [DOOR], 'the door of an old failure stays');

  // the station's service vanished in the middle of a run, and the run went on by itself once it was back: nothing is left to try again
  const q = await open(), work = q.chat('Budget', 'agent'); await q.go(work);
  const recoveries = rows => q.station.refuse.set('/api/run-recoveries', { status: 200, body: { recoveries: rows } }); recoveries([]);
  await q.send('count the invoices'); const lost = runs(q)[0]; await lost.line('agent.token', { delta: 'Counting' }); await lost.drop(); await q.sleep(20); await q.settle();
  A.eq(buttons(q), [AGAIN], 'the reply that broke off offers Try again');
  recoveries([{ runId: lost.id, streamId: work.id, agentId: 'agent', canAutoContinue: true, startedAt: Date.now(), userTitle: 'count the invoices', recoveryToken: 't' }]);
  q.station.refuse.set('/api/run-recoveries/continue', { status: 200, body: { continuationToken: 'c' } });
  await q.ring(2000); await q.sleep(20); await q.settle();
  A.eq([runs(q).length, !!runs(q)[1].body.recovery, buttons(q)], [2, true, []], 'the run goes on by itself: the button is gone while it works');
  await runs(q)[1].end('There are 4.'); await q.settle(); A.eq(buttons(q), [], 'and after it went well');
  await q.go(q.chat('Other', 'mira')); await q.go(work); A.eq(buttons(q), [], 'also when the chat is opened again');
  // an agent without a desk: the desk line under it asks its own thing, it does not take the button away (12-24)
  for (const [how, stop] of [['failed', (at, r) => fail(at, r, 'HTTP 503 upstream unavailable')], ['stopped', (_, r) => r.end('', 'cancelled')]]) {
    const q = await open(); const mine = q.chat('Stamps', 'mira'), desk = () => [...q.document.querySelectorAll('.choice')].map(b => b.textContent);
    q.App.needsWorkstation = id => id === 'mira'; await q.go(mine);
    await q.send('count the stamps'); await stop(q, runs(q)[0]); await q.settle();
    await q.go(q.chat('Other', 'finn')); await q.go(mine);
    A.eq(desk(), [AGAIN, '▤ PLACE ITS DESK', 'later'], how + ', another chat and back: Try again still stands, the desk line under it');
    [...q.document.querySelectorAll('.choice')].find(b => b.textContent === AGAIN).click(); await q.settle();
    A.eq([runs(q).length, runs(q)[1].said, desk().includes(AGAIN)], [2, 'count the stamps', false], how + ': and it runs that message');
    await runs(q)[1].end('There are 3 stamps.'); await q.settle();
  }
  A.report('old-try-again');
})();
