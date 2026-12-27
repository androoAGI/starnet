/* node test/slash-new-chat-race.test.js — A COMMAND THE PAGE CARRIES OUT ITSELF HAPPENS AT ENTER (0.17 comparison, C15, 2026-12-24).

   THE BUG. "/new", Enter, and at once a message, on a busy PC. Every command went to the station first, only to be told "do it in the
   page": until that answer came the chat just left was still on screen. A message sent in that gap went to it. Words typed in that gap
   and sent a moment later were left behind in its box when the new chat opened, and were found neither in the new chat nor at the model.
   /undo, /clear, /retry and the rest waited the same way, and then took hold of the message sent after them.

   The real COMMS page runs here (test/helpers/chat-rig.js), the station answering late at one step after the other. */
'use strict';
const A = require('./_assert.js');
const rig = require('./helpers/chat-rig.js');

(async () => {
  const words = 'the blue folder, please';
  const said = w => w.history.filter(m => m.role === 'user').map(m => m.content);
  // every address the page asks while it opens, warms its lists, takes a command and sends a message
  const probe = await rig.open(); await probe.go(probe.chat('Old', 'agent')); await probe.send('/new'); await probe.send(words);
  const routes = [...new Set(probe.station.asked.map(a => String((a && a.route) || (a && a.url) || a).split('?')[0].replace(/^\S+ /, '')))].filter(r => r.startsWith('/api/') && r !== '/api/run');
  A.ok(routes.length >= 3, 'the steps that can be late: ' + routes.join(' '));

  for (const slow of routes.concat('/api/slash/dispatch')) for (const early of [true, false]) {
    const station = rig.makeStation(), at = slow + (early ? ' late from the start' : ' late from the command on') + ': ';
    let release = early ? station.hold(slow) : null;
    const p = await rig.open({ station }), old = p.chat('Old', 'agent'); p.App.openWorkstream(old.id); if (!early) { await p.settle(); release = station.hold(slow); }
    p.type('/new'); p.press('Enter');                   // the message follows in the same breath: nothing has answered yet
    const here = p.now(); p.type(words); p.press('Enter'); await p.settle();
    const there = p.now(); release(); await p.settle(); await p.sleep(5); await p.settle();
    A.ok(here !== old && here === there && p.now() === here, at + 'the new chat is on screen at Enter and stays');
    A.eq([said(here), said(old), p.box()], [[words], ['hello'], ''], at + 'the message is in the new chat, not in the one just left, and not in a box');
    A.eq(p.station.runs.map(r => [r.chat, r.said]), [[here.id, words]], at + 'and it is what the model was asked');
  }

  { // typed while /new was on its way, sent after it landed: the words used to stay behind
    const station = rig.makeStation(), p = await rig.open({ station }), old = p.chat('Old', 'agent'); await p.go(old);
    const release = station.hold('/api/slash/dispatch');
    p.type('/new'); p.press('Enter'); p.type(words); release(); await p.settle();
    A.eq([p.now() === old, p.box()], [false, words], 'words typed right after /new are in the box of the chat on screen');
    p.press('Enter'); await p.settle();
    A.eq(p.station.runs.map(r => [r.chat, r.said]), [[p.now().id, words]], 'and Enter sends them there');
  }
  for (const [cmd, keeps] of [['/undo', []], ['/clear', null]]) { // a command about what stood there never takes the message sent after it
    const station = rig.makeStation(), p = await rig.open({ station }), old = p.chat('Old', 'agent'); await p.go(old);
    const release = station.hold('/api/slash/dispatch');
    p.type(cmd); p.press('Enter'); p.type(words); p.press('Enter'); await p.settle(); release(); await p.settle(); await p.settle();
    A.ok(said(p.now()).includes(words), cmd + ', then a message: the message stays (' + JSON.stringify(said(p.now())) + ')');
    A.eq(p.station.runs.map(r => r.said), [words], cmd + ', then a message: the model was asked it once');
  }
  for (const [key, shut] of [['Escape', true], ['', false]]) { // the models of "/model " land late: a list you put away stays away, one that is open fills
    const p = await rig.open(); let give; p.Harness.listModels = () => new Promise(r => { give = r; });
    await p.go(p.chat('Desk', 'agent')); p.type('/model '); await p.settle(); const pop = p.document.getElementById('chat-slash');
    A.eq(pop.hidden, false, 'the list opens while the models are read');
    if (key) p.press(key); give([{ id: 'a/one' }, { id: 'b/two' }]); await p.settle();
    A.eq([pop.hidden, /a\/one/.test(pop.textContent)], [shut, !shut], shut ? 'closed with Esc: it does not come back' : 'left open: the models are in it');
  }
  A.report('slash-new-chat-race.test');
})().catch(e => { console.error('FAIL: ' + (e && e.stack || e)); process.exit(1); });
