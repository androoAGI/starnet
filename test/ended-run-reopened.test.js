/* node test/ended-run-reopened.test.js: a chat opened again still says how its last run ended (12-23).
   A run that said something and then failed, or was stopped, came back with its words only: the station keeps those words, and the merge
   took them for the run's answer, so the warning, the stop's reason and Try again were gone. The real COMMS page over the station's own
   rows (test/helpers/chat-rig.js), in each merge mode. */
'use strict';
const A = require('./_assert.js');
const { open, makeStation } = require('./helpers/chat-rig.js');
const M = require('../frontend/app/turnmerge.js');
const AGAIN = '↻ Try again', PART = 'I will look at the folder first.', WORDS = 'Now I am counting the files.', FAILED = /servers are having trouble/;

(async () => {
  for (const mode of ['id', 'shadow', 'legacy']) {
    const env = name => (name === 'STARNET_TURNID_MERGE' ? mode : undefined);
    const keep = (run, words) => { run.messages.push({ role: 'assistant', content: words }); run.writer.drain(run.messages); };
    const rest = async p => { await p.settle(); await p.sleep(10); await p.settle(); };
    const buttons = p => [...p.document.querySelectorAll('#chat-log .choice')].map(b => b.textContent).filter(t => t === AGAIN);
    const times = (p, words) => p.lines().join('\n').split(words).length - 1;
    // the station keeps `kept`, the page saw `saw`; then the chat is opened again, and once more
    const ran = async (kept, saw, over) => {
      const p = await open({ station: makeStation({ env }) }), chat = p.chat('Budget', 'agent'); await p.go(chat); await p.send('count the files');
      const run = p.station.runs.filter(r => r.chat)[0];
      for (const words of kept) keep(run, words);
      await run.line('agent.token', { delta: saw }); await over(p, run); await rest(p);
      const q = await p.reopen(); await q.go(chat.id); await rest(q);
      const r = await q.reopen(); await r.go(chat.id); await rest(r);
      return [q, r, chat];
    };
    const failed = await ran([PART, WORDS], WORDS, async (p, run) => { await run.line('agent.run.error', { message: 'HTTP 503 upstream unavailable' }); await run.end('', 'error'); });
    for (const p of failed.slice(0, 2)) {
      A.eq([times(p, PART), times(p, WORDS)], [1, 1], mode + ', failed: what it said is there once');
      A.eq([p.lines().filter(l => FAILED.test(l)).length, buttons(p)], [1, [AGAIN]], mode + ', failed: so is the warning, with Try again');
    }
    // the station went away in the middle of a reply: it never kept the last words, and the page did
    for (const p of (await ran([PART], WORDS, async (q, run) => { await run.line('agent.run.error', { message: 'HTTP 503 upstream unavailable' }); await run.end('', 'error'); })).slice(0, 2))
      A.eq([times(p, PART), times(p, WORDS), p.lines().filter(l => FAILED.test(l)).length], [1, 1, 1], mode + ', failed with words only the page has: they stay, before the warning');
    // the page can be a few words behind the station when it stops
    // (the rollback merge drops a blank row, as it always did)
    for (const saw of mode === 'id' ? [WORDS, 'Now I am cou', ''] : [WORDS, 'Now I am cou']) for (const [how, stop, why] of [
      ['STOP', async p => { await p.send('/stop'); }, /stopped by you/i], ['E-STOP', async (p, run) => { await run.end('', 'cancelled'); }, /stopped from outside/i]]) {
      const name = mode + ', ' + how + ' after ' + JSON.stringify(saw) + ': ';
      for (const p of (await ran([PART, WORDS], saw, stop)).slice(0, 2)) {
        A.eq([times(p, PART), times(p, 'Now I am cou')], [1, 1], name + 'what it said is there once');
        A.eq([(p.log().match(new RegExp(why.source, 'gi')) || []).length, buttons(p)], [1, [AGAIN]], name + 'so is the reason, with Try again');
      }
    }
    { // Try again went well: neither the warning nor its button comes back
      const [, p, chat] = await ran([PART, WORDS], WORDS, async (q, run) => { await run.line('agent.run.error', { message: 'HTTP 503 upstream unavailable' }); await run.end('', 'error'); });
      [...p.document.querySelectorAll('#chat-log .choice')].find(b => b.textContent === AGAIN).click(); await rest(p);
      const next = p.station.runs.filter(r => r.chat).at(-1); await next.end('There are 4.', 'done'); await rest(p);
      const q = await p.reopen(); await q.go(chat.id); await rest(q);
      A.eq([times(q, 'There are 4.'), buttons(q)], [1, []], mode + ', tried again: the answer, and nothing left to try');
    }
  }
  { // a later run of the same question answered (this chat was open elsewhere): the first run's warning and stop are over
    const T = require('../frontend/app/turnkinds.js').runTurnId('run-one'), row = (role, content, run, more) => Object.assign({ role, content, turnId: T, sourceRunId: run, ts: 5 }, more);
    const station = [row('user', 'count', 'r1', { rowId: 1, directive: true }), row('assistant', WORDS, 'r1', { rowId: 2 }), row('assistant', 'There are 4.', 'r2', { rowId: 3 })].map(r => Object.assign({ streamId: 's' }, r));
    const identity = { v: 2, streamId: 's', fromRowId: 1, liveRunIds: [], collided: [], retracted: [], forgottenAt: 0, forgotten: { keys: [], runIds: [] }, modes: { merge: 'id' } };
    for (const end of [{ error: true, content: '⚠ no' }, { stopped: true, stopNote: 'stopped by you' }]) {
      const saved = [row('user', 'count', 'r1'), row('assistant', WORDS, 'r1', end)], both = M.merge(saved, station, { identity }).rows, first = M.merge(saved, station.slice(0, 2), { identity }).rows;
      A.eq([both.map(r => r.content), both.some(r => r.error || r.stopped || r.ended)], [['count', WORDS, 'There are 4.'], false], (end.error ? 'failed' : 'stopped') + ', then answered: only the answer counts');
      A.ok(first.some(r => r.error || r.ended) && JSON.stringify(M.merge(first, station.slice(0, 2), { identity }).rows) === JSON.stringify(first), 'and until then it stays, however often the chat is read');
    }
  }
  // the failure is the page's own line, never words of the agent: a phone's message does not hand it to the model
  A.eq(M.splitSteer([{ role: 'assistant', content: WORDS }, { role: 'assistant', content: '⚠ no', error: true }]).map(r => r.content), [WORDS], 'a failure line is not replayed as speech');
  A.report('ended-run-reopened');
})();
