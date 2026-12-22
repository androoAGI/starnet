/* node test/trigger-folder-edit.test.js — CHANGING WHAT A FOLDER RULE LOOKS FOR NEVER SETS OLD FILES OFF (0.17 review A4).

   A file the conditions skip is not marked, so it was judged again on every look: a rule for "invoice" that lost its condition a week later
   ran the twelve photos lying in the folder, at once. New conditions start from now on, the way a new folder and a resume do: files
   already in the folder count as seen. A save that changes anything else swallows nothing that still waits its turn, and the form
   sends every field back each time, so what counts is whether the conditions really differ.

   REAL: the form's own draft and SAVE button (frontend/app/workflowpanel.js), the PATCH route lifted from sidecar/index.js, the input checks,
   the trigger runner and the folder watcher on real files. STAND-IN: the hub that would run the workflow, the folder policy (its own
   test: routing.triggers.test.js) and the clock. */
'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const A = require('./_assert.js');
const { readSidecarSource } = require('./helpers/source.js');
const { makeTriggerRunner } = require('../sidecar/routing/trigger-runner.js');
const { makeFolderWatcher } = require('../sidecar/routing/trigger-folder.js');
const TriggerSources = require('../sidecar/routing/trigger-sources.js');
const TriggerEvents = require('../sidecar/routing/trigger-events.js');

const routeSrc = A.fnBody(readSidecarSource(), 'async function handleTriggerId(');
const panelSrc = fs.readFileSync(path.join(__dirname, '../frontend/app/workflowpanel.js'), 'utf8');
const sandbox = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-folder-edit-'));
const copy = x => JSON.parse(JSON.stringify(x));
const quiet = async () => { for (let i = 0; i < 40; i++) await new Promise(setImmediate); };
const has = value => ({ field: 'name', op: 'contains', value });
let rigs = 0;

function rig(conditions, more) {
  const dir = path.join(sandbox, 'in-' + (++rigs)); fs.mkdirSync(dir);
  const s = { dir, clock: 1000, ran: [], halted: false, updating: false, hold: null, disk: { triggers: { triggers: [] }, seen: {} } };
  let n = 0;
  const watcher = makeFolderWatcher({ fsp: fs.promises, pathMod: path, settleMs: 0 });
  s.runner = makeTriggerRunner({
    load: () => copy(s.disk.triggers), save: v => { if (s.full) throw new Error('disk full'); s.disk.triggers = copy(v); }, warn: () => {}, seen: { load: () => copy(s.disk.seen), save: v => { s.disk.seen = copy(v); } },
    makeHub: () => ({ onInbound: async m => { s.ran.push(path.basename(/^File: (.+)$/m.exec(m.text)[1])); if (s.hold) await s.hold; } }),
    plan: () => ({ lines: [{ lineId: 'L1' }], reach: { ada: true }, lineOfAgent: { ada: 'L1' } }), halted: () => s.halted, updating: () => s.updating, watcher, now: () => s.clock, newId: () => 'id' + (++n) + 'abcdef0123'
  });
  s.drop = (...names) => { for (const name of names) { const f = path.join(dir, name); fs.writeFileSync(f, 'the words of ' + name); fs.utimesSync(f, 0.5, 0.5); } };
  s.look = async times => { for (let i = 0; i < (times || 4); i++) { s.clock += 5; await s.runner.tickFolders(); await quiet(); } };
  s.rule = () => s.runner.view(s.id);
  const route = new Function('triggerRunner', 'triggerJson', 'mintTriggerSecret', 'triggerView', 'readTriggerBody', 'TriggerSources', 'triggerSources', 'triggerFolderPolicy', 'triggerWatcher', 'TriggerEvents', routeSrc + '\nreturn handleTriggerId;')(
    s.runner, (res, status, body) => { res.status = status; res.body = body; }, null, t => t, async req => ({ ok: true, body: req.body }), TriggerSources, null, { check: async p => ({ ok: true, path: p }) }, watcher, TriggerEvents);
  s.patch = async body => { const res = {}; s.clock += 5; await route({ method: 'PATCH', body }, res, ['', s.id]); return res; };

  // the page: EDIT opens the saved rule as a draft, change(F) is what the person does in the form, SAVE CHANGES sends it. -> the line it shows
  const nodes = {}, panelEl = { querySelector: q => nodes[q] || (nodes[q] = { focus() {}, classList: { toggle() {} }, querySelectorAll: () => [] }) };
  const page = vm.runInNewContext(panelSrc.replace('  return { open, close, isOpen,', '  el = panelEl; H = { sfx() {}, api: p => p }; return { S, ltDraft, wireLineTriggers, open, close, isOpen,') + '\nWorkflowPanel;', {
    panelEl, U: require('../frontend/js/util.js'), WorkflowLine: require('../frontend/app/workflowline.js'),
    fetch: (url, init) => (init.method ? s.patch(JSON.parse(init.body)).then(r => ({ status: r.status, ok: r.status === 200, json: async () => copy(r.body) })) : new Promise(() => {}))
  });
  s.edit = async change => {
    page.S.lineKey = 'L1'; page.S.lt = { maxPerHourCeiling: 120 };
    const F = page.S.ltForm = page.ltDraft('folder', copy(s.rule()));
    change(F);
    page.wireLineTriggers();
    nodes['#lt-save'].onclick();
    await quiet(); for (let i = 0; i < 200 && page.S.ltMsg.t === 'saving…'; i++) await new Promise(r => setTimeout(r, 5));
    return page.S.ltMsg.t;
  };
  s.id = s.runner.create(Object.assign({ kind: 'folder', lineId: 'L1', name: 'Invoices', config: Object.assign({ path: dir, task: 'Book it' }, conditions ? { match: 'all', conditions } : {}) }, more), { baselineKeys: [] }).trigger.id;
  return s;
}

(async () => {
  try {
    const PHOTOS = Array.from({ length: 12 }, (_, i) => 'photo-' + (i + 1) + '.txt');

    /* ---- 1. the conditions change: what lies in the folder counts as seen, what arrives afterwards runs ---- */
    const CHANGES = [
      ['the only condition is removed', [has('invoice')], F => { F.conditions = []; }],
      ['the condition asks for something else', [has('invoice')], F => { F.conditions[0].value = 'photo'; }],
      ['another comparison', [{ field: 'name', op: 'equals', value: 'photo' }], F => { F.conditions[0].op = 'startsWith'; }],
      ['ALL becomes ANY', [has('invoice'), has('photo')], F => { F.match = 'any'; }]
    ];
    for (const [what, before, change] of CHANGES) {
      const at = '(1, ' + what + ') ', s = rig(before);
      s.drop(...PHOTOS); await s.look();
      A.eq(s.ran, [], at + 'control: the rule skips the photos');
      s.clock += 7 * 24 * 3600 * 1000; await s.look();
      const said = await s.edit(change);
      await s.look(8);
      A.eq(s.ran, [], at + 'week-old files stay put');
      A.eq(said, '✓ changes saved — files already in the folder are skipped', at + 'and the page says so');
      s.drop('photo-new.txt'); await s.look();
      A.eq(s.ran, ['photo-new.txt'], at + 'a file that arrives after the edit runs, once');
    }

    /* ---- 2. anything else changes: what was rightly waiting still runs ---- */
    const OTHER = [
      ['the name', [has('invoice')], F => { F.name = 'Bills'; }],
      ['the task', [has('invoice')], F => { F.task = 'Book it today'; }],
      ['the hourly limit', [has('invoice')], F => { F.rate = '5'; }],
      ['nothing at all', [has('invoice')], () => {}],
      ['the name of a rule saved before conditions existed', null, F => { F.name = 'Bills'; }],
      ['only the case of a condition', [has('invoice')], F => { F.conditions[0].value = ' Invoice '; }],
      ['only the order of the conditions', [has('invoice'), { field: 'name', op: 'endsWith', value: '.txt' }], F => { F.conditions.reverse(); }],
      ['a condition entered a second time', [has('invoice')], F => { F.conditions.push(has('INVOICE')); }],
      ['ANY picked with a single condition', [has('invoice')], F => { F.match = 'any'; }]
    ];
    for (const [what, before, change] of OTHER) {
      const at = '(2, ' + what + ') ', s = rig(before);
      s.halted = true;   // automation is stopped: the files wait in the folder
      s.drop('invoice-1.txt', 'invoice-2.txt'); await s.look();
      const said = await s.edit(change);
      s.halted = false; await s.look(8);
      A.eq([s.ran.slice().sort(), said], [['invoice-1.txt', 'invoice-2.txt'], '✓ changes saved'], at + 'the waiting files run, once each');
    }

    {
      const s = rig([has('invoice')]);
      s.halted = true; s.drop('invoice-1.txt'); await s.look();
      const r = await s.patch({ config: { task: 'Book it today' } });
      s.halted = false; await s.look();
      A.eq([r.body.existingSkipped, s.ran, s.rule().config.conditions], [false, ['invoice-1.txt'], [has('invoice')]], '(2, a request that sends only the task) the waiting file runs, once');
    }

    /* ---- 3. a file already admitted, waiting behind the workflow at work, keeps its turn, even when it has to wait in the folder again ---- */
    {
      const s = rig([has('invoice')]);
      let finish; s.hold = new Promise(r => { finish = r; });
      s.drop('invoice-1.txt'); await s.look(); s.drop('invoice-2.txt'); await s.look();
      A.eq([s.ran, s.rule().queued], [['invoice-1.txt'], 1], '(3) control: the second file waits behind the first');
      await s.edit(F => { F.conditions[0].value = 'invoice-'; });
      s.updating = true; finish(); await quiet(); await s.look();
      A.eq([s.ran, s.rule().queued], [['invoice-1.txt'], 0], '(3) control: an update sends it back to the folder');
      s.updating = false; await s.look();
      A.eq(s.ran, ['invoice-1.txt', 'invoice-2.txt'], '(3) and it still runs, once');
    }

    /* ---- 4. a folder that cannot be read: new conditions are refused with the reason, since what lies in it cannot be told apart ---- */
    {
      const s = rig([has('invoice')]);
      fs.rmSync(s.dir, { recursive: true });
      const before = s.rule().config;
      A.ok(/^✕ the folder no longer exists: /.test(await s.edit(F => { F.conditions = []; })), '(4) the page says the folder is gone');
      A.eq(s.rule().config, before, '(4) and the rule keeps its conditions');
      A.eq([await s.edit(F => { F.name = 'Bills'; }), s.rule().name], ['✓ changes saved', 'Bills'], '(4) a new name is saved all the same');
    }

    /* ---- 4b. an edit that could not be saved changes nothing: what waited still runs ---- */
    {
      const s = rig([has('invoice')]);
      s.halted = true; s.drop('invoice-1.txt'); await s.look();
      s.full = true;
      A.eq(await s.edit(F => { F.conditions = []; }), '✕ the trigger could not be saved', '(4b) the page says the edit was not saved');
      s.full = false; s.halted = false; await s.look();
      A.eq([s.ran, s.rule().config.conditions], [['invoice-1.txt'], [has('invoice')]], '(4b) the waiting file runs under the old conditions');
    }

    /* ---- 5. a file that already ran and is away while the conditions change (a cloud folder syncing) does not run a second time ---- */
    for (const [what, change] of [['new conditions', s => s.edit(F => { F.conditions = []; })], ['a pause and a resume', async s => { await s.patch({ enabled: false }); await s.patch({ enabled: true }); }]]) {
      const s = rig([has('invoice')]), away = path.join(sandbox, 'away.txt');
      s.drop('invoice-1.txt'); await s.look();
      fs.renameSync(path.join(s.dir, 'invoice-1.txt'), away);
      await change(s); await s.look();
      fs.renameSync(away, path.join(s.dir, 'invoice-1.txt')); await s.look();
      A.eq(s.ran, ['invoice-1.txt'], '(5, ' + what + ') the file ran once, not again when it came back');
      s.drop('invoice-2.txt'); await s.look();
      A.eq(s.ran, ['invoice-1.txt', 'invoice-2.txt'], '(5, ' + what + ') and a new file runs');
    }
    {
      const s = rig([has('invoice')]), other = path.join(sandbox, 'other'); fs.mkdirSync(other);
      s.drop('invoice-1.txt'); await s.look();
      await s.patch({ config: { path: other } });
      fs.renameSync(path.join(s.dir, 'invoice-1.txt'), path.join(other, 'invoice-1.txt')); await s.look();
      A.eq(s.ran, ['invoice-1.txt', 'invoice-1.txt'], '(5) put into the new folder of a rule that was moved, the same file is an arrival there');
    }

    /* ---- 6. a paused rule takes new conditions while its folder is away (a drive unplugged): its resume skips what is there ---- */
    {
      const s = rig([has('invoice')]), away = s.dir + '-away';
      s.drop(...PHOTOS); await s.patch({ enabled: false });
      fs.renameSync(s.dir, away);
      A.eq([await s.edit(F => { F.conditions = []; }), s.rule().config.conditions], ['✓ changes saved', []], '(6) the new conditions are saved');
      fs.renameSync(away, s.dir);
      const back = await s.patch({ enabled: true }); await s.look();
      A.eq([back.status, back.body.existingSkipped, s.ran], [200, true, []], '(6) the resume starts from now on');
      s.drop('photo-new.txt'); await s.look();
      A.eq(s.ran, ['photo-new.txt'], '(6) and a new file runs');
    }
  } finally { fs.rmSync(sandbox, { recursive: true, force: true }); }
  A.report('trigger-folder-edit.test');
})().catch(e => { console.error(e); process.exit(1); });
