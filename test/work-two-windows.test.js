'use strict';
/* test/work-two-windows.test.js: the same workflow changed in two browser windows at once (2026-12-21, review D4, second round).

   Each window has a copy of the station from when it loaded. Window A had unsaved words; window B saved the same workflow. Save in A
   said "This workflow changed. Open it again in Work." and opening it again compared A's copy with itself, so it refused for ever.
   The rule: the station's row comes into A's copy, the words stay, the page says where the two met, and Save works.

   Real parts: the Work window, the schedule review (workflowedit.js), the station's side of it (sidecar/workflow-edit.js), and what
   each window sends and the station merges on a save (cloudsavecore.js, sidecar/save-merge.js). Only the wire is a stub. */
const assert = require('node:assert/strict');
const workWindow = require('./helpers/work-window');
const Core = require('../frontend/app/cloudsavecore');
const SaveMerge = require('../sidecar/save-merge');
const Edit = require('../sidecar/workflow-edit');
const R = require('../frontend/app/workroutes');

const TASKS = [{ aid: 'orion', text: 'Summarize the notes.' }, { aid: 'luna', text: 'Polish the summary.' }];
const KEPT = 'This workflow changed after you started editing. Your edits are kept.';
const copy = v => JSON.parse(JSON.stringify(v));

// one browser window's station, and what its next save tells the station's file
function browser(host, st) {
  let base = { station: st.serialize() };
  return { st, land() {
    const doc = { station: copy(st.serialize()) };
    host.file = SaveMerge.merge(host.file, doc, Core.mergeDelta(base, doc), {}).doc;
    base = doc;
  } };
}
async function start({ scheduled = true } = {}) {
  const host = { file: null, jobs: [] };
  const w = workWindow({ scripts: ['workflowedit'], globals: { CloudSave: { flushForUpdate: async () => { host.a.land(); return { ok: true }; } } } });
  w.pickedRoom = null;
  w.key = w.save('Weekly digest', TASKS);
  host.file = { station: copy(w.st.serialize()) };
  host.a = browser(host, w.st);
  const other = w.env.WorldModel.create(copy(host.file.station)), b = browser(host, other);
  if (scheduled) host.jobs = [{ id: 'job1', name: 'Weekly digest', agentId: 'orion', dockId: w.line(w.key).steps[0].id, runsLine: true, prompt: TASKS[0].text,
    schedule: { kind: 'cron', expr: '0 9 * * 1' }, nextRunAt: new Date(Date.now() + 864e5).toISOString(), enabled: true, state: 'scheduled' }];
  const cron = { now: Date.now, running: () => false, jobs: () => host.jobs, read: () => ({ status: 'ok', doc: host.file }), scan: () => ({ ok: true }), degraded: () => false,
    hasAgent: () => true, parseAgent: v => v, leases: new Map(), withCronWrite: async f => { host.jobs = f(host.jobs); } };
  w.reply = (url, body) => {
    if (body?.workflowEdit) return new Promise((done, no) => Edit.handle(copy(body.workflowEdit), { ...cron, json: (status, j) => done({ __status: status, ...j }) }).catch(no));
    return url.includes('/api/save') ? { ok: true, save: copy(host.file) } : null;
  };
  w.open = async () => { w.win.openHome(); await w.settle(); await w.press('[data-route="' + w.key + '"]'); };
  w.alert = () => w.$('[role="alert"]')?.textContent || '';
  w.status = () => w.$('footer [role="status"]')?.textContent || '';
  w.box = () => w.$('#ws-purpose').value;
  w.words = () => w.line(w.key).steps.map(s => s.brief);
  // the other window opens the workflow, changes it and saves
  w.elsewhere = change => {
    const row = R.rows(other, w.env.Pipeline).find(r => r.id === w.key);
    const res = R.change(other, w.env, { ...row, ...change(row), routeVersion: JSON.stringify(row) }, 'saved', row.id);
    assert.ok(res.ok, res.msg); b.land();
  };
  w.onDisk = () => host.file.station.meta.workflows.find(r => r.id === w.key);
  w.host = host; w.other = other;
  await w.open();
  return w;
}
const step2 = text => row => ({ tasks: row.tasks.map((t, i) => i ? { ...t, text } : t) });

(async () => {
  for (const scheduled of [true, false]) {
    const w = await start({ scheduled }), why = scheduled ? 'scheduled' : 'no schedule';
    await w.type('#ws-purpose', 'Summarize the notes in five bullets.');
    w.elsewhere(step2('Check the names.'));
    await w.press('Save changes');
    assert.deepEqual(w.onDisk().tasks.map(t => t.text), [TASKS[0].text, 'Check the names.'], why + ': nothing is overwritten unseen');
    assert.deepEqual([w.alert(), w.status(), w.box()], ['', KEPT, 'Summarize the notes in five bullets.'], why);
    await w.press('[data-pos="1"]');
    assert.equal(w.box(), 'Check the names.', why + ': the other window’s step');
    await w.press('Save changes');
    if (scheduled) {
      assert.match(w.text(), /Apply to future runs\?.*Summarize the notes in five bullets\..*Check the names\./);
      await w.press('Apply changes');
      assert.deepEqual([w.host.jobs[0].enabled, w.host.jobs[0].prompt], [true, 'Summarize the notes in five bullets.']);
    }
    assert.equal(w.alert(), '', why);
    assert.match(w.status(), /^(✓ )?Saved/, why);
    assert.deepEqual(w.onDisk().tasks.map(t => t.text), ['Summarize the notes in five bullets.', 'Check the names.'], why);
  }
  // both windows changed the step on screen
  {
    const w = await start();
    await w.press('[data-pos="1"]');
    await w.type('#ws-purpose', 'Polish it for customers.');
    w.elsewhere(step2('Polish it for the board.'));
    await w.press('Save changes');
    assert.equal(w.alert(), 'Step 2 also changed somewhere else. Your version is kept, and the other one is below it.');
    assert.equal(w.box(), 'Polish it for customers.');
    assert.equal(w.$('.ws-page div.ws-received').textContent, 'Other version of this step · LUNAPolish it for the board.');
    await w.press('Save changes');
    await w.press('Apply changes');
    assert.deepEqual(w.onDisk().tasks.map(t => t.text), [TASKS[0].text, 'Polish it for customers.']);
  }

  // this window changed only the name, the other one a step: both are stored, and the page says so
  for (const change of [step2('Check the names.'), () => ({ requireInput: true })]) {
    const w = await start({ scheduled: false });
    await w.type('#ws-name', 'Digest for the board');
    w.elsewhere(change);
    await w.press('Save changes'); await w.settle();
    const row = w.onDisk();
    assert.deepEqual([row.name, row.tasks[1].text, row.requireInput], ['Digest for the board', change({ tasks: TASKS }).tasks?.[1].text || TASKS[1].text, change({ tasks: TASKS }).requireInput]);
    assert.match(w.status(), /^(✓ )?Saved/, 'not "Save unconfirmed"');
  }
  // but a name that did not arrive is not called saved
  {
    const w = await start({ scheduled: false });
    await w.type('#ws-name', 'Digest for the board');
    const land = w.host.a.land;
    w.host.a.land = () => { land(); w.host.file.station.meta.workflows[0].name = 'Someone else'; };
    await w.press('Save changes'); await w.settle();
    assert.match(w.status(), /^Save unconfirmed/);
  }

  // a change with nothing to compare still says why Save did not go through yet; one that was archived is saved again
  for (const change of [() => ({ requireInput: true }), null]) {
    const w = await start({ scheduled: !!change });
    await w.type('#ws-purpose', 'Five bullets.');
    if (change) w.elsewhere(change); else { w.host.file.station.meta.workflows[0].mode = 'archived'; }
    await w.press('Save changes');
    assert.deepEqual([w.alert(), w.status(), w.box()], ['', KEPT, 'Five bullets.']);
    if (!change) { w.win.openHome(); await w.settle(); assert.deepEqual(w.keys('[data-resume]'), [], 'and only once'); await w.press('[data-route="' + w.key + '"]'); assert.equal(w.box(), 'Five bullets.', 'still in the list'); }
    await w.press('Save changes');
    if (change) await w.press('Apply changes');
    assert.deepEqual([w.alert(), w.onDisk().mode, w.onDisk().requireInput, w.onDisk().tasks[0].text], ['', 'saved', change ? true : undefined, 'Five bullets.']);
  }

  // Undo of an edit on the floor never takes the other window's save back
  {
    const w = await start();
    for (const name of ['Studio', 'Attic']) assert.ok(w.st.renameRoom(w.room, name).ok);
    assert.ok(w.st.undo().ok);
    await w.type('#ws-purpose', 'Five bullets.');
    w.elsewhere(step2('Check the names.'));
    await w.press('Save changes');
    assert.ok(w.st.undo().ok);
    assert.deepEqual(w.words(), [TASKS[0].text, 'Check the names.']);
    assert.ok(w.st.redo().ok && w.st.redo().ok);
    assert.equal(w.st.roomById(w.room).name, 'Attic');
    assert.deepEqual(w.words(), [TASKS[0].text, 'Check the names.']);
    w.host.a.land();
    assert.equal(w.onDisk().tasks[1].text, 'Check the names.');
  }

  // this window's own save that has not reached the station yet is never mistaken for an old copy
  for (const online of [true, false]) {
    const w = await start();
    const row = w.line(w.key).route.row;
    assert.ok(R.change(w.st, w.env, { ...row, name: 'Mine', routeVersion: JSON.stringify(row) }, 'saved', row.id).ok);
    await w.open();
    await w.type('#ws-purpose', 'Five bullets.');
    if (!online) w.ctx.CloudSave.flushForUpdate = async () => ({ ok: false });
    await w.press('Save changes');
    assert.equal(w.alert(), 'This workflow changed. Open it again in Work.');
    assert.deepEqual([w.line(w.key).name, w.box()], ['Mine', 'Five bullets.']);
    if (!online) continue;
    await w.press('Save changes');
    await w.press('Apply changes');
    assert.deepEqual([w.onDisk().name, w.onDisk().tasks[0].text], ['Mine', 'Five bullets.']);
  }

  // Improve · Coach saves through the same review without this page's draft: it refuses once, and the next opening is up to date
  {
    const w = await start(), said = [];
    w.elsewhere(step2('Check the names.'));
    const row = w.line(w.key).route.row, d = { ...row, key: w.key, tasks: [{ ...row.tasks[0], text: 'Coached.' }, row.tasks[1]] };
    const review = require('../frontend/app/workflowedit').create({ active: () => true, warn: m => said.push(m), ui: { routes: R, floor: w.win._floor, env: () => w.env, sync() {}, paint() {}, focus() {},
      stationFile: async () => { w.host.a.land(); return copy(w.host.file.station); }, post: async (url, body) => { const r = await w.reply(url, body); return { status: r.__status, j: r }; } } });
    await review.check(d, row, () => assert.fail('never saved over the other window'));
    assert.deepEqual(said, ['This workflow changed. Open it again in Work.']);
    assert.deepEqual(w.words(), [TASKS[0].text, 'Check the names.']);
  }
  console.log('PASS work-two-windows');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
