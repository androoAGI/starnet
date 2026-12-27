/* node test/access-confirm.page.test.js — FULL ACCESS WAITS FOR YOUR ANSWER, AND A REFUSAL SAYS WHY.

   Moving the slider to FULL ACCESS asks once more with CONFIRM FULL ACCESS. That question went away by itself after four
   seconds, and any redraw of the crew (a rename, a level gained) took it away at once. Then every change the station
   refused at the desk read "Crew access change cancelled." though nobody had cancelled anything, and the station's own
   reason was thrown away (0.17 review C4). Now the question stands until it is answered, the slider moves or the pane is
   left, and "cancelled" is only said when the person pressed No.

   What this runs: the shipped window code over a stub station with the real desk confirmation behind it
   (test/helpers/access-page.js). */
'use strict';
const A = require('./_assert.js');
const { accessPage } = require('./helpers/access-page.js');

const CREW = () => [
  { id: 'agent', name: 'NOVA', approvalMode: 'ask', executionProfile: 'trusted-project' },
  { id: 'b', name: 'BOB', approvalMode: 'ask', executionProfile: 'trusted-project' }];
const LEVEL = 'LET IT WORK', FULL = 'FULL ACCESS', PENDING = 'PENDING';
const CANCELLED = 'Crew access change cancelled.';
const LATE = 'That confirmation was not for this change, or it ran out. Confirm it again.';
const open = async (o, id) => {
  const w = accessPage(Object.assign({ crew: CREW() }, o));
  await w.boot();
  const at = id ? w.dossier(id) : w.permissions();
  await w.settle();
  return { w, at };
};
const said = w => (w.notes.length ? w.notes[w.notes.length - 1].text : '');

(async () => {
  for (const id of ['', 'agent']) {
    const where = id ? 'dossier: ' : 'Permissions: ';
    // ---- 1. it waits as long as it takes ----
    {
      const { w, at } = await open({}, id);
      at.slide(98);
      A.eq([at.word, at.asks, w.dialogs.length], [PENDING, true, 0], where + 'FULL ACCESS asks first, and changes nothing yet');
      w.later(30000);
      A.eq([at.word, at.asks], [PENDING, true], where + 'half a minute later it still asks');
      at.confirm(); await w.settle();
      A.eq([at.word, at.asks, w.held('agent').approvalMode], [FULL, false, 'full'], where + 'and the answer is taken');
      A.eq([w.dialogs.length, w.held('b').approvalMode], [1, id ? 'ask' : 'full'], where + 'once, for exactly who it named');
    }
    // ---- 2. the crew is drawn again meanwhile (a level gained), or an agent gets a new name ----
    {
      const { w, at } = await open({}, id);
      at.pick(2);
      w.redrawCrew(); await w.settle();
      A.eq([at.word, at.asks], [PENDING, true], where + 'a redraw of the same crew leaves the question standing');
      w.app.setAgentName('b', 'ranger');
      A.eq([at.word, at.asks], [PENDING, true], where + 'a new name does too, while it is checked');
      await w.settle();
      A.eq([at.word, at.asks], [PENDING, true], where + 'and after');
      at.confirm(); await w.settle();
      A.eq([at.word, w.held('agent').approvalMode], [FULL, 'full'], where + 'and it can still be answered');
    }
    // ---- 3. answered in the moment the crew is being checked ----
    {
      const { w, at } = await open({}, id);
      at.pick(2);
      w.redrawCrew();
      at.confirm(); await w.settle();
      A.eq([at.word, w.held('agent').approvalMode], [FULL, 'full'], where + 'an answer given during a check is not lost');
    }
    // ---- 4. what does take it away ----
    {
      const { w, at } = await open({}, id);
      const gone = async (how, act) => {
        at.pick(2); const asked = at.asks;
        await act(); await w.settle();
        A.eq([asked, at.asks, at.word], [true, false, LEVEL], where + how);
      };
      await gone('pressing CANCEL', () => at.cancel());
      await gone('pressing Escape', () => A.eq(at.key('Escape'), true, where + 'Escape answers the question, not the window'));
      await gone('pressing Escape while the crew is checked', () => { w.redrawCrew(); A.eq(at.key('Escape'), true, where + 'then too'); });
      await gone('leaving for another part of the window', () => at.hide());
      at.show(); await w.settle();
      A.eq([at.asks, at.word], [false, LEVEL], where + 'and it does not come back with the pane');
      await gone('the window put aside', () => at.park());
      at.unpark(); await w.settle();
      at.pick(2); at.range.value = 40; at.range.fire('input');
      A.eq([at.asks, at.word], [false, 'PREVIEW'], where + 'moving the slider');
      at.range.fire('pointercancel');
      A.eq(w.dialogs.length, 0, where + 'none of which asked for anything');
    }
    // ---- 5. the access itself changed elsewhere: an old question is never answered for a new situation ----
    {
      const { w, at } = await open({}, id);
      at.pick(2);
      Object.assign(w.held('agent'), { executionProfile: 'remote-ssh' });
      w.redrawCrew(); await w.settle();   // the next check reads it
      A.eq(at.asks, false, where + 'a level changed in another window takes the question away');
    }
  }

  // ---- 6. a new agent, or another agent's dossier ----
  {
    const { w, at } = await open({});
    at.pick(2);
    w.live.set('n', { id: 'n', name: 'NEWT', approvalMode: 'ask', executionProfile: 'trusted-project', docs: { identity: 'You are NEWT.' }, systemPrompt: '' });
    w.redrawCrew(); w.app.pushRoster(); await w.settle();
    A.eq([at.asks, at.word], [false, LEVEL], 'a question about two agents is not answered for three');
    const card = w.dossier('agent'); await w.settle();
    card.pick(2);
    A.eq(card.asks, true, 'setup: NOVA\'s dossier asks');
    w.turnTo('b'); await w.settle();
    A.eq(card.asks, false, 'BOB\'s page does not carry her question');
    w.turnTo('agent'); await w.settle();
    A.eq(card.asks, false, 'and hers does not come back with it');
  }

  // ---- 7. who said no, and why ----
  const CASES = [
    ['desktop: No in the dialog', { mode: 'desktop' }, w => { w.desk = 'no'; }, CANCELLED],
    ['desktop: Yes, five seconds too late', { mode: 'desktop' }, w => { w.desk = () => { w.later(125000); return 'yes'; }; }, LATE],
    ['desktop: Yes, while the agent was changed', { mode: 'desktop' }, w => { w.desk = () => { w.held('agent').soul = 'Another agent now.'; return 'yes'; }; }, LATE],
    ['browser: CANCEL', { mode: 'browser' }, w => { w.types = () => null; }, CANCELLED],
    ['browser: one digit wrong', { mode: 'browser' }, w => { w.types = code => String((Number(code[0]) + 1) % 10) + code.slice(1); }, 'That confirmation code was wrong. Confirm it again with the new code.'],
    ['browser: not a code at all', { mode: 'browser' }, w => { w.types = () => 'yes'; }, 'Confirm this change first: '],
    ['browser: no terminal to print the code in', { mode: 'browser', terminal: false }, () => {}, 'No confirmation code was displayed. Use the StarNet desktop window or run this station in an interactive terminal and retry.'],
    ['the station refuses', { mode: 'desktop' }, w => { w.station.blocked = 'Turn off the station override first.'; }, 'Turn off the station override first.']
  ];
  for (const [name, o, set, why] of CASES) {
    const pane = await open(o); set(pane.w);
    pane.at.pick(2); pane.at.confirm(); await pane.w.settle();
    A.ok(pane.at.error.startsWith(why), 'Permissions, ' + name + ': ' + JSON.stringify(pane.at.error));
    A.eq([pane.at.word, pane.w.held('agent').approvalMode, pane.at.asks], [LEVEL, 'ask', false], name + ': nothing changed, and the pane shows it');
    const card = await open(o, 'agent'); set(card.w);
    card.at.pick(2); card.at.confirm(); await card.w.settle();
    A.ok(said(card.w).startsWith('NOVA · ' + why), 'dossier, ' + name + ': ' + JSON.stringify(said(card.w)));
  }
  { // an agent that finished a task while the question was open is the same agent: the yes counts (12-23)
    const pane = await open({ mode: 'desktop' }); pane.w.desk = () => { pane.w.held('agent').track = '3 tasks done'; return 'yes'; };
    pane.at.pick(2); pane.at.confirm(); await pane.w.settle();
    A.eq([pane.at.error, pane.w.held('agent').approvalMode], ['', 'full'], 'desktop: Yes, while an agent finished a task: the yes counts');
  }
  A.report('access-confirm.page.test');
})().catch(e => { console.error(e); process.exitCode = 1; });
