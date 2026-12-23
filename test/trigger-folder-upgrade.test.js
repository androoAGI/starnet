'use strict';
/* node test/trigger-folder-upgrade.test.js: a folder that was already watched when 0.17 came, with more files than one look reads
   (0.17 release hold).

   Arming a folder rule writes down every file already there, so that only files which land afterwards start a job. 0.16.0 wrote down only
   the first 500. The rest were in no record, and each one started a paid job as soon as room was made: the very thing the 0.17 note asks for
   ("Move finished files out of it"). The first look after the update writes the rest down. Real files in a temporary folder, the real
   watcher and runner, a look of 3 files instead of 500, and a record exactly as 0.16.0 left it. */
const A = require('./_assert.js');
const fs = require('fs'), os = require('os'), path = require('path');
const T = require('../sidecar/routing/triggers.js');
const { makeFolderWatcher } = require('../sidecar/routing/trigger-folder.js');
const { makeTriggerRunner } = require('../sidecar/routing/trigger-runner.js');
const LOOK = 3, OLD = 1e9;   // seconds: a date years before anything here
const wait = ms => new Promise(r => setTimeout(r, ms));

async function station(names, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-trg-up-')), at = n => path.join(dir, n);
  const put = (n, old) => { fs.writeFileSync(at(n), 'the words of ' + n); if (old) fs.utimesSync(at(n), OLD, OLD); };
  for (const n of names) put(n, true);
  // files somewhere else on the same drive, older than the rule: moving one into the folder keeps both its dates
  const else_ = fs.mkdtempSync(path.join(os.tmpdir(), 'sk-trg-else-'));
  for (const n of ['moved.txt', 'zz1.txt', 'zz2.txt']) { fs.writeFileSync(path.join(else_, n), 'the words of ' + n); fs.utimesSync(path.join(else_, n), OLD, OLD); }
  await wait(30);
  const armed = Date.now(), first = fs.readdirSync(dir).slice(0, opts.wrote ?? LOOK);
  await wait(30);
  const disk = { triggers: { triggers: [{ id: 'trg_abcdef012345', kind: 'folder', lineId: 'L1', name: 'Drops', enabled: true, maxPerHour: 60, config: { path: dir, task: '' }, createdAt: armed, updatedAt: armed }] },
    seen: { trg_abcdef012345: Object.fromEntries(first.map(n => [T.fileKey(n, fs.statSync(at(n))), armed])) } };
  const jobs = [], runs = {}; let n = 0, clock = Date.now(), saves = true;
  const copy = v => JSON.parse(JSON.stringify(v));
  // a start of StarNet over the same disk; `looks` polls of its folder timer
  const start = () => {
    const R = makeTriggerRunner({
      load: () => T.normalizeAll(copy(disk.triggers)), save: v => { disk.triggers = copy(v); },
      seen: { load: () => T.normalizeSeen(copy(disk.seen)), save: v => { if (!saves) throw Error('disk full'); disk.seen = copy(v); } },
      plan: () => ({ lines: [{ lineId: 'L1' }], reach: { a: true }, lineOfAgent: { a: 'L1' } }), dayCap: () => ({ cap: null, spent: 0 }), halted: () => false, shipsToOutbox: () => true,
      runsFor: id => runs[id] || [], emit() {}, warn() {}, now: () => clock, newId: () => 'id' + (++n) + 'abcdef0123456789',
      watcher: makeFolderWatcher({ fsp: fs.promises, pathMod: path, settleMs: 0, maxEntries: LOOK }),
      makeHub: hooks => ({ _internals: { inflight: new Map() }, close() {}, async onInbound(msg) {
        const to = hooks.onRouted({ agentId: 'a', dockId: 'b1' }), id = hooks.streamId();
        hooks.onResolved({ chatId: msg.chatId, agentId: to.agentId, isTask: true, lineId: 'L1', dockId: 'b1' });
        jobs.push((/the words of (\S+)/.exec(msg.text) || [])[1]);
        runs[id] = [{ runId: 'r' + n, agentId: 'a', reason: 'done', usd: 0.01, streamId: id }];
        hooks.onLineOutcome({ agentId: 'a', dockId: 'b1', outcome: 'delivered' });
      } })
    });
    return { R, async looks(k = 5) { for (let i = 0; i < k; i++) { clock = Math.max(clock + 3000, Date.now()); await R.tickFolders(); await wait(15); } return jobs.splice(0).sort(); } };
  };
  return { dir, at, put, start, disk, saving: on => { saves = on; }, drop: (...x) => x.forEach(f => fs.unlinkSync(at(f))), moveIn: (...x) => x.forEach(f => fs.renameSync(path.join(else_, f), at(f))),
    end: () => { for (const x of [dir, else_]) fs.rmSync(x, { recursive: true, force: true }); } };
}
const NAMES = ['a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt', 'f.txt', 'g.txt'];
const over = R => /more than 3 files/.test(R.view('trg_abcdef012345').lastError || '');

(async () => {
  {
    const s = await station(NAMES);
    try {
      const up = s.start();
      A.eq([await up.looks(), over(up.R)], [[], true], 'after the update: no old file starts, and the rule says the folder is over the limit');
      s.drop('a.txt', 'b.txt', 'c.txt');
      A.eq(await up.looks(), [], 'the person moves finished files out, as it asks: the old files behind them start nothing');
      s.drop('d.txt', 'e.txt', 'f.txt'); s.put('new.txt');
      A.eq([await up.looks(), over(up.R)], [['new.txt'], false], 'and a new file starts its job');
      const again = s.start();
      A.eq(await again.looks(), [], 'nothing starts at the next start of StarNet either');
    } finally { s.end(); }
  }
  // what came after the rule was made is no old file, also when it lies past the look
  {
    const s = await station(NAMES);
    try {
      s.put('y-saved.txt'); s.put('z-copied.txt', true);   // a copy keeps the date of what it was copied from
      const up = s.start();
      A.eq(await up.looks(), [], 'two files landed past the look before the update: they still wait for room');
      s.drop(...NAMES);
      A.eq(await up.looks(), ['y-saved.txt', 'z-copied.txt'], 'room is made: both start, the copied one too, whatever its own date');
    } finally { s.end(); }
  }
  // the rest is written down once: an old file moved in past the look later on waits for room and then starts, as it always did
  {
    const s = await station(NAMES);
    try {
      A.eq(await s.start().looks(), [], 'the first look');
      s.moveIn('zz1.txt', 'zz2.txt');
      const next = s.start();
      A.eq(await next.looks(), [], 'two old files are moved in past the look, and StarNet starts again');
      s.drop(...NAMES);
      A.eq(await next.looks(), ['zz1.txt', 'zz2.txt'], 'room is made: both start');
    } finally { s.end(); }
  }
  // room was made while StarNet was closed, before the update's first look
  {
    const s = await station(NAMES);
    try {
      s.drop('a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt');
      s.moveIn('moved.txt');
      A.eq(await s.start().looks(), ['moved.txt'], 'the old files that came into view start nothing; one moved in since does');
    } finally { s.end(); }
  }
  // a folder that was not over the limit when the rule was made has nothing left out: what is unread in it is new
  {
    const s = await station(NAMES.slice(0, 2));
    try {
      for (const n of NAMES.slice(2)) s.put(n, true);
      const up = s.start();
      A.eq(await up.looks(), ['c.txt'], 'one new file is in view');
      s.drop('a.txt', 'b.txt', 'c.txt');
      A.eq(await up.looks(), ['d.txt', 'e.txt', 'f.txt'], 'the others start as room is made');
    } finally { s.end(); }
  }
  // it cannot be written down: nothing starts from a guess, and it is tried again
  {
    const s = await station(NAMES);
    try {
      s.drop('a.txt', 'b.txt', 'c.txt'); s.saving(false);
      const up = s.start();
      const said = () => up.R.view('trg_abcdef012345').lastError;
      A.eq([await up.looks(), said()], [[], 'the files already in this folder could not be recorded, so nothing starts from it yet'], 'the record cannot be saved: no job starts, and the rule says why');
      s.saving(true);
      A.eq([await up.looks(), over(up.R)], [[], true], 'and once it can, the old files are written down, and the rule says only that the folder is over the limit');
      s.put('new.txt'); s.drop('d.txt', 'e.txt');
      A.eq(await up.looks(), ['new.txt'], 'the rule works again');
    } finally { s.end(); }
  }
  A.report('trigger-folder-upgrade.test');
})().catch(e => { console.log('FAIL: trigger-folder-upgrade.test threw - ' + (e && e.stack || e)); process.exit(1); });
