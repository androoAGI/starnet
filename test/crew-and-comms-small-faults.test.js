/* node test/crew-and-comms-small-faults.test.js: three small untruths of the crew list and COMMS (12-25).
   "SHOW n MORE" counted the hidden Projects list too; a renamed agent kept its old name over the messages on screen; a sent picture that
   could not be read back stood there as a broken-picture sign. */
'use strict';
const A = require('./_assert.js');
const Dom = require('./helpers/page-dom.js');
const Rig = require('./helpers/chat-rig.js');
const { readFrontendFile } = require('./helpers/frontend-source.js');
const { functionSourceIn } = require('./helpers/source.js');

(async () => {
  for (const size of ['', 'wide']) {   // the names, and the cards of the panel dragged wide
    const row = (cls, id) => '<li class="ws-row ' + cls + '" tabindex="0"' + (id ? ' data-id="' + id + '"' : '') + '></li>';
    const { document } = Dom.page('<div id="page"><ul>' + ['a', 'b', 'c', 'd', 'e'].map(id => row('', id)).join('') + '</ul><ul id="projects">' + row('proj-row').repeat(3) + '</ul></div><button id="more"></button>');
    const fold = new Function('setText', 'size', 'const cols = 3, shelf = false, flat = () => false, dress = () => {};' + functionSourceIn(readFrontendFile('app/crewrail.js'), 'fold') + '\nreturn fold;')((n, t) => { n.textContent = t; }, size);
    const more = document.getElementById('more'), d = { page: document.getElementById('page'), more, full: false, feed: { childElementCount: 0 }, plus: {}, root: { style: { setProperty() {} } } };
    fold(d);
    A.eq(more.textContent, 'Show 2 more', 'the line counts the chats it brings, not the folders of the Projects list');
    A.eq(document.querySelectorAll('.proj-row.cf-older').length, 0, 'and it folds no folder away');
  }
  {
    const p = await Rig.open(), ws = p.chat('Budget', 'agent'); await p.go(ws); await p.send('hello'); await p.station.runs[0].end('Hello there.');
    const names = () => [...p.document.querySelectorAll('#chat-log .cmsg.agent > .cmsg-head > .who')].map(e => e.textContent), before = names();
    const me = p.App.agents().find(a => a.id === 'agent'), old = me.name;
    A.ok(before.length > 0 && before.every(n => n === old), 'the replies stand under the agent\'s name');
    me.name = 'JUNIPER'; p.Chat.refreshAgentIdentity();
    A.eq(names(), before.map(() => 'JUNIPER'), 'a renamed agent has its new name over the messages on screen at once');
    me.name = old;
  }
  {
    const p = await Rig.open(), ws = p.chat('Shop', 'agent'), other = p.chat('Else', 'agent'); await p.go(other);
    ws.history.push({ role: 'user', content: 'what is this', attachments: [{ name: 'shop front.png', path: 'uploads/gone.png', kind: 'image' }] });
    const back = p.station.hold('/api/file'); await p.go(ws);
    const frame = () => p.document.querySelector('#chat-log .chat-attach-view');
    A.eq([frame().querySelectorAll('a.thumb.loading').length, frame().querySelectorAll('.filechip').length], [1, 0], 'an empty frame until the picture is read back');
    await back();
    A.eq([frame().querySelectorAll('img').length, frame().textContent.trim()], [0, 'shop front.png'], 'a picture that cannot be read back is its file, not a broken-picture sign');
  }
  A.report('crew-and-comms-small-faults');
})().catch(e => { console.log('FAIL: ' + (e && e.stack || e)); process.exit(1); });
