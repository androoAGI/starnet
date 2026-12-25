/* node test/retry-replaced-try.test.js: Try again after a stopped answer, with and without a restart in between (12-25).
   The station takes the first try back (a retract, reason 'retry'): its own replay never sends those words again, and the chat keeps them
   on screen. Read back from the station they came without their stop line, looked like an ordinary answer above the new one, and the
   page sent both with the next question. The real COMMS page over the station's own rows (test/helpers/chat-rig.js), in each merge mode. */
'use strict';
const A = require('./_assert.js');
const { open, makeStation } = require('./helpers/chat-rig.js');
const CUT = 'I will begin with the inven', GOOD = 'The handover is ready.', ASK = 'write the handover', NEXT = 'what is still open?';

(async () => {
  const rest = async p => { await p.settle(); await p.sleep(20); await p.settle(); };
  const again = p => [...p.document.querySelectorAll('#chat-log .choice')].filter(b => /Try again/.test(b.textContent));
  const runs = p => p.station.runs.filter(r => r.chat);
  // what the chat shows of this turn, in order, each line once
  const seen = p => p.lines().map(l => [CUT, GOOD, ASK].find(w => l.includes(w)) || (/⏹ stopped by you/i.test(l) ? 'STOPPED' : '')).filter(Boolean);
  const sent = run => run.body.messages.map(m => m.content);
  const reopen = async (p, chat) => { const q = await p.reopen(); await q.go(chat.id); await rest(q); return q; };

  for (const mode of ['id', 'shadow', 'legacy']) {
    const walk = async (restart, over) => {
      let p = await open({ station: makeStation({ env: name => (name === 'STARNET_TURNID_MERGE' ? mode : undefined) }) });
      const chat = p.chat('Garden', 'agent'); await p.go(chat); await p.send(ASK);
      const first = runs(p)[0]; first.messages.push({ role: 'assistant', content: CUT });
      await first.line('agent.token', { delta: CUT }); await over(p, first); await rest(p);
      if (restart) p = await reopen(p, chat);
      A.eq(again(p).length, 1, mode + ': the stopped answer offers Try again');
      again(p)[0].click(); A.eq(again(p).length, 0, mode + ': the pressed Try again is gone at once'); await rest(p);
      const second = runs(p)[1];
      A.eq([second.body.retryOf === first.body.turnId, sent(second).slice(-1), sent(second).includes(CUT)], [true, [ASK], false], mode + ': Try again asks the same message again, without the first try');
      await second.end(GOOD); await rest(p);
      return [p, chat];
    };
    const stop = async (p, run) => { await p.send('/stop'); run.writer.drain(run.messages); run.record = { reason: 'cancelled' }; };
    const same = [];
    for (const restart of [false, true]) {
      const name = mode + (restart ? ', restart, Try again: ' : ', Try again: ');
      const [p, chat] = await walk(restart, stop);
      A.eq(seen(p), [ASK, CUT, 'STOPPED', GOOD], name + 'the first try stays above the answer and says it was stopped');
      const q = await reopen(p, chat);
      A.eq(seen(q), [ASK, CUT, 'STOPPED', GOOD], name + 'and still does the next time the chat is opened');
      A.eq(again(q).length, 0, name + 'the answered message offers no second Try again');
      await q.send(NEXT); await rest(q);
      const next = sent(runs(q)[2]);
      A.eq(next.slice(-3), [ASK, GOOD, NEXT], name + 'the next question sends the message and its one answer, never the first try');
      same.push(next);
    }
    A.eq(same[0], same[1], mode + ': a restart before Try again changes nothing in what is sent');
    // the next question without opening the chat again
    const [r] = await walk(true, stop); await r.send(NEXT); await rest(r);
    A.eq(sent(runs(r)[2]).slice(-3), [ASK, GOOD, NEXT], mode + ': nor in the same sitting');
    // an answer that failed in the middle is taken back by its Try again too
    const [f, failedChat] = await walk(false, async (p, run) => { await run.line('agent.run.error', { message: 'HTTP 503 upstream unavailable' }); await run.end('', 'error'); });
    const g = await reopen(f, failedChat); await g.send(NEXT); await rest(g);
    A.eq(sent(runs(g)[2]).slice(-3), [ASK, GOOD, NEXT], mode + ', failed, Try again: the failed words are not sent again');
    // the page's own copy of these rows is lost: the station says which try was taken back
    const [lost, lostChat] = await walk(false, stop), row = lost.station.store.view('display', lostChat.id, { limit: 20 });
    A.eq(row.filter(one => one.role === 'assistant').map(one => [one.content, one.replaced]).slice(-2), [[CUT, true], [GOOD, undefined]], mode + ': the station names the replaced try on its rows');
  }
  A.report('retry-replaced-try.test');
})().catch(e => { console.error(e); process.exit(1); });
