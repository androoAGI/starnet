/* node test/comms-table-align.test.js — IN A TABLE, NUMBERS LINE UP ON THE RIGHT AND WORDS READ FROM THE LEFT (0.17 review, E4).

   Every column but the first was pushed to the right, words too. The tables here come from a reply drawn by the real chat.js
   (helpers/chat-rig.js); where each cell stands is read from the page's real stylesheets (helpers/page-css.js). */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');
const { page } = require('./helpers/page-dom.js');
const { pageCss } = require('./helpers/page-css.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');

const [, bodyClass, body] = /<body class="([^"]*)"[^>]*>([\s\S]*)<\/body>/.exec(readFrontendFile('frontend/index.html').replace(/<script[\s\S]*?<\/script>/g, ''));
const table = (head, ...rows) => ['', '| ' + head.join(' | ') + ' |', '|' + head.map(() => '---|').join('')].concat(rows.map(r => '| ' + r.join(' | ') + ' |'), '').join('\n');

(async () => {
  const p = await open(); await p.go(p.chat('Report', 'agent')); await p.send('compare them');
  await p.station.runs[0].end([
    table(['Plan', 'Best for', 'What you get'], ['Free', 'trying it out', 'one agent'], ['Pro', 'a small team', '5 agents and more']),
    table(['Month', 'Users', 'Income', 'Change', 'Speed', 'Note'], ['May', '1,204', '$12.50', '-3.5%', '12 ms', 'slow start'], ['June', '**980**', '—', '+4%', '1.2 s', '2026 plan'], ['July', '1.1M', '($1,200)', 'n/a', '~900 ms', '']),
    table(['Rank', 'Date', 'Version', 'Open'], ['1', '2026-12-21', 'v0.17', '—'], ['2', '2026-12-09', '0.16.0', '-'])
  ].join('\nand\n'));
  const drawn = p.document.getElementById('chat-log').innerHTML; p.close();

  const { document } = page(body); document.body.className = bodyClass + ' screens-enhanced';
  document.getElementById('screen-game').classList.add('active');
  const log = document.getElementById('chat-log'); log.innerHTML = drawn;
  const css = pageCss({ width: 1440, height: 900 }), sides = row => [...row.children].map(cell => css.get(cell, 'text-align') || 'left');
  const [words, numbers, mixed] = [...log.querySelectorAll('.cmsg.agent > .body .md-table')].map(t => [...t.querySelectorAll('tr')].map(sides));

  A.eq(words, Array(3).fill(['left', 'left', 'left']), 'a table of words reads from the left, headings too');
  A.eq(numbers, Array(4).fill(['left', 'right', 'right', 'right', 'right', 'left']), 'counts, money, percentages and times line up on the right under their headings; a note beside them does not');
  A.eq(mixed, Array(3).fill(['left', 'left', 'left', 'left']), 'dates, versions and an empty column are no numbers, and the first column stays where it is');
  A.report('comms-table-align.test');
})().catch(e => { console.error('FAIL: comms-table-align.test threw — ' + (e && e.stack || e)); process.exit(1); });
