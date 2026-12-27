/* node test/damaged-chat-row.test.js: one damaged row in a saved chat hides itself and nothing else (12-23).
   An empty row (null) stopped the redraw half way, so the chat opened without its later messages and without asking the station for
   new ones; a row whose content was not text did it on every open. The real COMMS page (test/helpers/chat-rig.js). */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');

(async () => {
  const has = (p, ...words) => words.filter(w => p.lines().some(l => l.includes(w)));
  for (const bad of [null, 7, { role: 'assistant', content: 5 }]) for (const at of [0, 1, 2]) {
    const how = JSON.stringify(bad) + ' at ' + at, p = await open(), chat = p.chat('Budget', 'agent'), other = p.chat('Other', 'mira');
    await p.go(other); chat.history.splice(at, 0, bad);
    p.station.write(chat.id, 'user', 'from the phone'); p.station.write(chat.id, 'assistant', 'phone answer');
    let threw = ''; try { await p.go(chat); } catch (e) { threw = String(e); }
    A.eq([threw, has(p, 'hello', 'from the phone', 'phone answer').length], ['', 3], how + ': the chat opens whole, the station\'s newer rows with it');
    await p.send('next'); await p.station.runs[0].end('Fine.'); await p.settle();
    const later = await p.reopen(); await later.go(chat.id);
    A.eq(has(later, 'hello', 'phone answer', 'next', 'Fine.').length, 4, how + ': it takes a message, and opens again after a restart');
  }
  A.report('damaged-chat-row');
})();
