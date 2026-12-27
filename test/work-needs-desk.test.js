'use strict';
/* test/work-needs-desk.test.js: an agent in a workflow has no desk (2026-12-21, review D5).

   Run, Test, Save and Update conveyor each had words of their own for it ("Choose a workstation for RESEARCHER ONE first."), and
   none named the button that helps: + Place desk, in the notice below the steps. The rule: a message about a missing desk says
   who needs it and names the button to press, as it is written on the page, and pressing it helps. Real window, real Work view,
   real station (test/helpers/work-window.js). */
const assert = require('node:assert/strict');
const workWindow = require('./helpers/work-window');
const Workstation = require('../frontend/app/workstation');

const TASKS = [{ aid: 'luna', text: 'Read the notes.' }, { aid: 'orion', text: 'Write the summary.' }];
const picker = { html: o => '<input id="' + o.inputId + '">', mount: () => ({ set() {} }) };
async function page() {
  const w = workWindow({ scripts: ['workflowrehearsal'], globals: { Workstation, SchedPicker: picker } });
  w.pickedRoom = null;
  w.key = w.save('Weekly digest', TASKS);
  w.open = async key => { w.win.openHome(); await w.settle(); await w.press('[data-route="' + key + '"]'); };
  w.lose = () => assert.ok(w.st.removeProp(w.st.homeWorkstation('orion').id).ok && !w.st.homeWorkstation('orion'));
  w.words = () => w.$('[role="alert"]')?.textContent || w.$('.ws-floor-summary')?.textContent || w.$('footer [role="status"]')?.textContent || '';
  // do what the message says, reading the buttons off the page
  w.follow = async () => {
    const keys = /Press (.*)\.$/.exec(w.words())[1].split(', then ');
    for (const k of keys) { assert.ok(w.find(k), 'the page has a ' + k + ' button: ' + w.keys().join(' | ')); await w.press(k); }
    assert.ok(w.st.homeWorkstation('orion'), 'and pressing it gives the agent a desk');
    assert.equal(w.$('[role="alert"]'), null, 'the message is gone');
  };
  await w.open(w.key);
  return w;
}
const sent = w => w.posts.filter(p => p.url.includes('/api/routing/sample')).length;

(async () => {
  const ways = {
    'Run from the Inbox': async w => { await w.press('[data-strip="inbox"]'); await w.type('#ws-run-input', 'These notes.'); await w.press('▶ Run workflow'); },
    'Test a saved step': async w => { await w.press('Test to here'); await w.press('Run with tools'); },
    'Test an edited step': async w => { await w.press('[data-pos="1"]'); await w.press('[data-strip="instructions"]'); await w.type('#ws-purpose', 'Write three lines.');
      await w.press('Test to here'); await w.press('Run with tools'); },
    'Set a schedule': async w => { await w.press('Repeat…'); await w.press('[data-strip="time"]'); }
  };
  for (const [name, go] of Object.entries(ways)) {
    const w = await page();
    w.lose();
    await go(w);
    assert.equal(w.words(), 'ORION needs a desk. Press + Place desk.', name);
    assert.equal(sent(w), 0, name + ': nothing was sent');
    await w.follow();
  }

  // saving works, and says what is still missing
  {
    const w = await page();
    w.lose();
    await w.press('[data-strip="instructions"]');
    await w.type('#ws-purpose', 'Read the notes twice.');
    await w.press('Save changes');
    assert.equal(w.words(), 'Saved in Work. ORION needs a desk. Press + Place desk.');
    assert.equal(w.line(w.key).steps[0].brief, 'Read the notes twice.');
    await w.follow();
  }

  // the conveyor page has no such button. The message leads back to it
  {
    const w = await page();
    await w.press('Preview conveyor');
    await w.press('Place conveyor');
    w.lose();
    await w.press('[data-strip="add"]');
    await w.type('#ws-purpose', 'Check the spelling.');
    await w.press('Update conveyor');
    assert.equal(w.words(), 'ORION needs a desk. Press ‹ Steps, then + Place desk.');
    await w.follow();
  }

  // neither has an opened result
  {
    const w = await page();
    w.jobs.set('job1', { id: 'job1', line: w.key, name: 'Weekly digest', text: 'x', inputStatus: 'full', status: 'delivered', outcome: 'delivered', startedAt: 1, endedAt: 2,
      output: 'The summary.', streamId: 's', runs: w.line(w.key).steps.map((s, i) => ({ agentId: s.agentId, runId: 'r' + i, dockId: s.id, reason: 'done' })).reverse() });
    w.said.r1 = 'The summary.';
    await w.open(w.key);
    w.lose();
    await w.press('Open');
    assert.equal(w.words(), 'ORION needs a desk. Press Back, then + Place desk.');
    await w.follow();
  }

  // the button has other words when the agent has a workstation that is not its home, or the room is full
  {
    const w = await page();
    w.lose();
    const r = w.st.roomById(w.room).rects[0];
    let bay;
    for (let y = r.y1; y <= r.y2 && !bay?.ok; y++) for (let x = r.x1; x <= r.x2 && !bay?.ok; x++) bay = w.st.addProp({ t: 'bay', agentId: 'orion', x, y, w: 2, h: 2 });
    assert.ok(bay.ok && !w.st.homeWorkstation('orion'));
    await ways['Test a saved step'](w);
    assert.equal(w.words(), 'ORION needs a computer. Press ' + w.$('[data-strip="home-bay"]').textContent + '.');
    await w.follow();
  }
  {
    const w = await page();
    w.lose();
    const r = w.st.roomById(w.room).rects[0];
    for (let y = r.y1; y <= r.y2; y++) for (let x = r.x1; x <= r.x2; x++) if (w.st.canPlaceProp('plant', x, y, 1, 1).ok) w.st.addProp({ t: 'plant', x, y, w: 1, h: 1 });
    await w.open(w.key);
    await w.press('+ Place desk');
    await ways['Test a saved step'](w);
    assert.equal(w.words(), 'ORION needs a desk. Press Place in Build.');
    assert.ok(w.find('Place in Build'));
  }
  // the notice names schedules and rules only when the page has read one of this workflow (it said "Enabled schedules may run."
  // on a brand-new one)
  {
    const w = await page(), other = w.save('Night report', [{ aid: 'orion', text: 'Report the night.' }]);
    const said = async (jobs, triggers) => {
      const cron = jobs && { enabled: true, jobs: jobs.map(j => ({ id: 'j', runsLine: true, enabled: true, state: 'scheduled', dockId: w.line(w.key).steps[0].id, ...j })) };
      const lt = triggers && { triggers: triggers.map(t => ({ id: 't', lineId: w.key, kind: 'folder', enabled: true, ...t })) };
      w.ctx.World.startFacts = () => jobs || triggers ? { cron: cron || null, lt: lt || null, chans: null } : null;
      await w.open(w.key);
      const all = w.$('.ws-home').textContent;
      assert.ok(all.startsWith('Step 2 · ORION needs a desk in DESIGN DECK.'), all);
      return all.slice(43).replace('+ Place desk', '').trim();
    };
    w.lose();
    const nothing = { 'nothing read yet': [], 'no schedule': [[], []], 'a paused schedule': [[{ enabled: false }]], 'a finished one': [[{ state: 'completed' }]],
      'an agent’s own schedule': [[{ runsLine: false }]], 'a schedule of another workflow': [[{ dockId: w.line(other).steps[0].id }]],
      'a paused rule': [[], [{ enabled: false }]], 'a rule of another workflow': [[], [{ lineId: other }]] };
    for (const [name, facts] of Object.entries(nothing)) assert.equal(await said(...facts), '', name);
    assert.equal(await said([{ enabled: false }, {}]), 'Enabled schedules may run.');
    for (const kind of ['folder', 'webhook', 'email', 'channel']) assert.equal(await said(null, [{ kind }]), 'Enabled rules may run.', kind);
    assert.equal(await said([{}], [{}]), 'Enabled schedules and rules may run.');
    w.win.openHome(); await w.settle();
    await w.press('+ New workflow');
    await w.press('[data-strip="change-agent"]');
    await w.press('[data-assign-strip="orion"]');
    assert.equal(w.$('.ws-home').textContent, 'ORION needs a desk in DESIGN DECK.+ Place desk', 'and a new workflow has neither');
  }
  // the Work list says a switched-off schedule is paused, never that the workflow is started by hand
  {
    const w = await page();
    const listed = async jobs => {
      w.ctx.World.startFacts = () => ({ cron: { enabled: true, jobs: jobs.map(j => ({ id: 'j', runsLine: true, enabled: true, state: 'scheduled', agentId: 'luna', dockId: w.line(w.key).steps[0].id, ...j })) }, lt: { triggers: [] }, chans: {} });
      w.win.openHome(); await w.settle();
      return w.$('[data-route="' + w.key + '"]').textContent;
    };
    assert.match(await listed([]), /Manual/);
    assert.match(await listed([{ enabled: false, state: 'paused' }]), /Schedule paused/);
    assert.match(await listed([{ enabled: false, state: 'completed', schedule: { kind: 'once' }, lastRunAt: 5 }]), /Manual/);
  }
  // an agent that is gone needs no computer: the workflow needs another agent
  {
    const w = await page();
    const listed = async () => { w.win.openHome(); await w.settle(); return w.$('[data-route="' + w.key + '"]').textContent; };
    w.lose();
    assert.match(await listed(), /Needs computer/);
    w.crew.splice(w.crew.findIndex(a => a.id === 'orion'), 1);
    assert.match(await listed(), /Choose an agent/);
  }
  // switching a computer on is the same promise, for this workflow and for the conveyor the computer stands on
  {
    const w = await page(), belt = w.place('Night report', [{ aid: 'orion', text: 'Report the night.' }]), step = w.line(belt).steps[0].id;
    w.lose();
    const bay = w.st.propById(step); delete bay.onboard; delete bay.homeBay;   // as an older save has it
    const said = async (...keys) => {
      const jobs = keys.map(key => ({ id: key, runsLine: true, enabled: true, state: 'scheduled', dockId: w.line(key).steps[0].id }));
      w.ctx.World.startFacts = () => ({ cron: { enabled: true, jobs }, lt: null, chans: null });
      await w.open(w.key);
      return w.$('.ws-home span').textContent;
    };
    assert.equal(await said(), 'ORION needs a computer. This turns on the computer.');
    for (const keys of [[w.key], [belt], [w.key, belt]]) assert.equal(await said(...keys), 'ORION needs a computer. This turns on the computer. Enabled schedules may run.');
  }
  console.log('PASS work-needs-desk');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
