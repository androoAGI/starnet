/* node test/new-chat-keeps-project.test.js: /new and /branch typed in a project's chat stay in that project (12-23).
   They opened a chat outside it, so the next message ran in the agent's own folder while the copied conversation spoke of the
   project's files. The real COMMS page (test/helpers/chat-rig.js): what is checked is the folder the station is asked to run in. */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');
const ROOT = 'C:/work/shop';

(async () => {
  for (const root of [ROOT, null]) for (const command of ['/new', '/branch side quest']) {
    const p = await open(), chat = p.chat('Shop', 'mira');
    await p.go(chat); if (root) p.ctx.Workstreams.setProjectRoot(chat.id, root);
    await p.send('list the open orders'); await p.station.runs[0].end('done');
    await p.send(command); await p.settle();
    A.ok(p.now().id !== chat.id, command + ' opened another chat');
    await p.send('and now the closed ones');
    const run = p.station.runs.filter(r => r.chat).at(-1);
    A.eq([run.said, run.agent, run.body.projectRoot || null], ['and now the closed ones', 'mira', root], command + (root ? ' in a project stays there' : ' outside of one stays outside'));
  }
  A.report('new-chat-keeps-project');
})();
