/* node test/build-decided-elsewhere.test.js — A FINISHED BUILD IS DECIDED ONCE (0.17.0, walked by hand).
   A build made while the person was away was kept in Files & reviews; its card in the chat beside that window still offered IMPLEMENT and
   DISCARD, and DISCARD there wrote the kept build off: "no longer available" over files that lay untouched in their folder. The open card
   follows a decision made anywhere (workshop.decided), like Files & reviews does; that the station refuses to discard a kept build is
   test/workshop-undo.e2e.test.js. */
'use strict';
const A = require('./_assert.js');
const { open } = require('./helpers/chat-rig.js');

const RUN = 'run-harbor', BUILD = { runId: RUN, agentId: 'agent', title: 'Harbor page', kind: 'files', summary: 'A page.', files: [{ path: 'notes.md', bytes: 5 }], implementPlan: { action: 'copy', dest: 'C:\\x' } };
const card = p => p.document.querySelector('#chat-log .workshop-return');
const keys = p => [...p.document.querySelectorAll('#chat-log .workshop-return button')].map(b => b.textContent);
const show = async () => {
  const p = await open({ also: ['awaywords', 'workshopstore'] });
  p.station.refuse.set('/api/workshop/pending', { status: 200, body: { ok: true, pending: [BUILD] } });
  p.station.refuse.set('/api/workshop/decide', { status: 200, body: { ok: true, decision: 'discard' } });
  p.get('WorkshopStore').init({ enabled: false });
  const w = p.Workstreams.adopt({ id: 'workshop-' + RUN, title: 'Harbor page', agentId: 'agent' }); await p.go(w); await p.sleep(30);
  return p;
};
const decided = async (p, more) => { p.get('U').bus.emit('workshop.decided', Object.assign({ agentId: 'agent', runId: RUN }, more)); await p.sleep(1700); };

(async () => {
  { // kept in Files & reviews
    const p = await show(); A.ok(keys(p).includes('Discard'), 'the card offers its keys: ' + keys(p));
    await decided(p, { decision: 'keep', destPath: 'C:\\Users\\me\\Desktop\\StarNet deliverables\\harbor-page' });
    A.eq([!!card(p), keys(p)], [false, []], 'kept elsewhere: the card with its keys is gone');
    A.ok(/Kept — files saved to C:\\Users\\me\\Desktop\\StarNet deliverables\\harbor-page\./.test(p.log()), 'and the chat says where the files are: ' + p.log().slice(-200));
  }
  { // discarded there
    const p = await show(); await decided(p, { decision: 'discard' });
    A.eq(!!card(p), false, 'discarded elsewhere: the card is gone'); A.ok(/Discarded — this idea won’t be rebuilt/.test(p.log()), 'and it says so');
  }
  { // another build, or "later": nothing changes
    const p = await show(); await decided(p, { decision: 'later' }); p.get('U').bus.emit('workshop.decided', { agentId: 'agent', runId: 'run-other', decision: 'keep' }); await p.sleep(1700);
    A.ok(keys(p).includes('Discard'), 'the card stays for its own decision');
  }
  { // the card's own press, whose event arrives before the station's answer: said once, in the card's words
    const p = await show(), release = p.station.hold('/api/workshop/decide'), key = () => [...p.document.querySelectorAll('.workshop-return button')].find(b => /^Discard/.test(b.textContent));
    key().onclick(); key().onclick(); await p.settle(); await decided(p, { decision: 'discard' }); await release(); await p.sleep(1700);
    A.eq(p.log().split('Discarded — this idea').length - 1, 1, 'one line for one decision');
  }
  A.report('build-decided-elsewhere');
})().catch(e => { console.error(e); process.exit(1); });
