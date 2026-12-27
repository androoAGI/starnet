'use strict';
/* node test/work-step-web.test.js: Work says when a step cannot search the web, in the words Build's step card uses (0.17 release hold).

   The sentence was only on the step card in Build Mode. A workflow made in Work has no card there, so nobody who made one ever read it.
   The real Work page on the seeded station; what each start may do is proved on a real station by workflow-web-by-start.http.test.js and
   workflow-web-withheld.http.test.js, the conditions by step-web.test.js. */
const A = require('./_assert.js');
const EquipmentHelp = require('../frontend/app/equipmenthelp.js');

function work(facts = {}) {
  const read = { chans: {}, cron: { enabled: true, jobs: [] }, lt: { triggers: [] } };
  const w = require('./helpers/work-window')({ globals: { EquipmentHelp, World: { syncPlan: () => Promise.resolve({ errors: [] }), bayLive: () => null, startFacts: () => read } } });
  for (const p of w.st.props().filter(p => p.t === 'comms_dish')) w.st.removeProp(p.id);
  w.read = read;
  return w;
}
const file = lineId => ({ id: 't1', kind: 'folder', lineId, enabled: true, config: { path: 'C:/in' } });
const LINE = /When a file, webhook, Gmail, chat or another workflow starts this workflow, this step cannot search the web\. To allow it, place a DISH in [^.]+\./;

(async () => {
  {
    const w = work(), key = w.save('Weekly triage', [{ aid: 'sage', text: 'Read the file.' }, { aid: 'luna', text: 'Write it up.' }]);
    const show = async (i = 0) => { w.pickedRoom = null; w.win.openHome(); await w.settle(); await w.press('[data-route="' + key + '"]'); await w.press('[data-pos="' + i + '"]'); };
    await show();
    A.ok(w.$('#ws-purpose') && !/search the web/.test(w.text()), 'only a person starts it: nothing about the web');
    w.read.lt.triggers.push(file(key));
    await show();
    A.ok(LINE.test(w.text()), 'a watched folder starts it: the step says so: ' + w.text().slice(0, 500));
    await show(1);
    A.ok(w.$('#ws-purpose').value === 'Write it up.' && LINE.test(w.text()), 'and so does the next step');
    w.crew.find(a => a.id === 'luna').approvalMode = 'full';
    await show(1);
    A.ok(!/search the web/.test(w.text()), 'an agent on Full Access may, for a file');
    await show(0);
    A.ok(LINE.test(w.text()), 'the one that asks first may not');
    delete w.crew.find(a => a.id === 'luna').approvalMode;
    const dish = w.st.props().find(p => p.agentId === 'sage' && p.t !== 'bay'), at = dish && w.st.roomAt(dish.x, dish.y);
    A.ok(at, 'fixture: SAGE has a desk in a room');
    const r = w.st.rooms().find(x => x.id === at), spot = r.rects.flatMap(q => Array.from({ length: (q.x2 - q.x1) * (q.y2 - q.y1) }, (_, i) => [q.x1 + i % (q.x2 - q.x1), q.y1 + Math.floor(i / (q.x2 - q.x1))])).find(([x, y]) => w.st.addProp({ t: 'comms_dish', x, y, w: 2, h: 2 }).ok);
    A.ok(spot, 'fixture: a dish stands in that room now');
    await show(0);
    A.ok(!/search the web/.test(w.text()), 'and the words go');
  }
  // a conveyor on the floor: the step under its diagram, on the workflow's own page
  {
    const w = work(), key = w.place('Weekly digest', [{ aid: 'sage', text: 'Read the file.' }, { aid: 'luna', text: 'Write it up.' }]);
    const step = async () => { w.win.open({ view: 'line', line: key, job: null, step: w.line(key).steps[1].id, more: true }); await w.settle(); };
    await step();
    A.ok(w.$('.wfw-stepbox') && !/search the web/.test(w.$('.wfw-stepbox').textContent), 'its step box says nothing while only a person starts it');
    w.read.lt.triggers.push(file(key));
    await step();
    A.ok(LINE.test(w.$('.wfw-stepbox').textContent), 'and says it once a folder does: ' + w.$('.wfw-stepbox').textContent.slice(0, 400));
  }
  A.report('work-step-web.test');
  process.exit(process.exitCode || 0);
})().catch(e => { console.error(e); process.exit(1); });
