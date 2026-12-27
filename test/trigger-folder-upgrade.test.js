'use strict';
/* node test/trigger-folder-upgrade.test.js: a folder that was already watched when 0.17 came, with more files than one look reads
   (0.17 release hold).

   Arming a folder rule writes down every file already there, so that only files which land afterwards start a job. 0.16.0 wrote down only
   the first 500. The rest were in no record, and each one started a paid job as soon as room was made: the very thing the 0.17 note asks for
   ("Move finished files out of it"). The first look after the update writes the rest down. Real files in a temporary folder, the real
   watcher and runner, a look of 3 files instead of 500, and a record exactly as 0.16.0 left it.

   0.17 itself writes down 2,500 at arming, and the ones behind those started jobs in the same way: from there on the rule goes by their
   dates (the last part; 5 files instead of 2,500). */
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
  if (opts.fresh) { disk.triggers = { triggers: [] }; disk.seen = {}; }
  const jobs = [], runs = {}; let n = 0, clock = Date.now(), saves = true;
  const watcher = makeFolderWatcher({ fsp: opts.fsp ? opts.fsp(fs.promises) : fs.promises, pathMod: path, settleMs: 0, maxEntries: LOOK, armEntries: opts.arm });
  const copy = v => JSON.parse(JSON.stringify(v));
  // a start of StarNet over the same disk; `looks` polls of its folder timer
  const start = () => {
    const R = makeTriggerRunner({
      load: () => T.normalizeAll(copy(disk.triggers)), save: v => { disk.triggers = copy(v); },
      seen: { load: () => T.normalizeSeen(copy(disk.seen)), save: v => { if (!saves) throw Error('disk full'); disk.seen = copy(v); } },
      plan: () => ({ lines: [{ lineId: 'L1' }], reach: { a: true }, lineOfAgent: { a: 'L1' } }), dayCap: () => ({ cap: null, spent: 0 }), halted: () => false, shipsToOutbox: () => true,
      runsFor: id => runs[id] || [], emit() {}, warn() {}, now: () => clock, newId: () => 'id' + (++n) + 'abcdef0123456789',
      watcher,
      makeHub: hooks => ({ _internals: { inflight: new Map() }, close() {}, async onInbound(msg) {
        const to = hooks.onRouted({ agentId: 'a', dockId: 'b1' }), id = hooks.streamId();
        hooks.onResolved({ chatId: msg.chatId, agentId: to.agentId, isTask: true, lineId: 'L1', dockId: 'b1' });
        jobs.push((/the words of (\S+)/.exec(msg.text) || [])[1]);
        runs[id] = [{ runId: 'r' + n, agentId: 'a', reason: 'done', usd: 0.01, streamId: id }];
        hooks.onLineOutcome({ agentId: 'a', dockId: 'b1', outcome: 'delivered' });
      } })
    });
    // what the panel does: the folder is read, then the rule is made, or switched on again
    const armed_ = async () => { const b = await watcher.baseline(dir, Date.now()); await wait(30); return { baselineKeys: b.keys, oldBefore: b.oldBefore }; };
    return { R, async hour() { const began = []; for (let i = 0; i < 14; i++) { clock += 280e3; began.push(...await this.looks(1)); } return began; }, asleep(h) { clock += h * 3600e3; }, async make() { return R.create({ kind: 'folder', lineId: 'L1', name: 'Drops', maxPerHour: 60, config: { path: dir, task: '' } }, await armed_()).trigger.id; },
      async again(id) { R.update(id, { enabled: false }); return R.update(id, { enabled: true }, await armed_()).ok; }, async looks(k = 5) { for (let i = 0; i < k; i++) { clock = Math.max(clock + 3000, Date.now()); await R.tickFolders(); await wait(15); for (const t of R.records()) if (/^the belt from a/.test(t.lastError || '')) R.clearError(t.id); } return jobs.splice(0).sort(); } };   // this small line ends nowhere, and a failed job is said before any note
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
  /* ---- MORE FILES THAN AN ARMING READS (0.17 hold): the ones behind them have no record, only their dates ---- */
  const OLDER = /[Ss]ome files here are older than this rule's record and start no job\. .*To run one, save it again\./, UNDATED = p => Object.assign({}, p, { stat: async f => { const st = await p.stat(f); st.birthtimeMs = 0; return st; } });
  for (const upgraded of [false, true]) {
    const s = await station(NAMES, { arm: 5, fresh: !upgraded }), how = upgraded ? 'armed before 0.17: ' : 'armed now: ';
    try {
      const up = s.start(), id = upgraded ? 'trg_abcdef012345' : await up.make(), said = () => up.R.view(id).lastError;
      A.eq([await up.looks(), said()], [[], 'this folder has more than 3 files, so new ones can be missed. Move finished files out of it, or choose another folder.'], how + 'no old file starts, and the rule says only that the folder is over the limit');
      s.drop('a.txt', 'b.txt', 'c.txt', 'd.txt', 'e.txt');
      A.eq(await up.looks(), [], how + 'the finished files are moved out: the two old ones that no arming recorded start nothing');
      A.ok(OLDER.test(said() || '') && /leave at most 5 files here and press PAUSE, then RESUME\.$/.test(said()) && up.R.view(id).blockedBy === null, how + 'and the rule says so, and is not shown as stopped: ' + said());
      s.put('new.txt');
      A.eq(await up.looks(), ['new.txt'], how + 'a new file starts its job');
      if (process.platform !== 'linux') { s.drop('new.txt'); s.put('copied.txt', true); A.eq(await up.looks(), ['copied.txt'], how + 'so does an old file copied in: its copy was created now'); s.drop('copied.txt'); s.put('new.txt'); await up.looks(); }
      s.moveIn('moved.txt');
      A.eq([await up.looks(), OLDER.test(said() || ''), (said() || '').length < 400], [[], true, true], how + 'an old file moved in keeps both its dates: it is left alone, and the rule goes on saying that this can be');
      const later = s.start();
      A.eq([await later.looks(), OLDER.test(later.R.view(id).lastError || '')], [[], true], how + 'the same after a restart');
      s.drop('f.txt', 'moved.txt', 'new.txt'); await later.looks(); s.drop('g.txt');
      A.eq([await later.looks(), later.R.view(id).lastError], [[], null], how + 'no such file is left: there is nothing to say');
      A.eq(await later.again(id), true, how + 'PAUSE, then RESUME, with room for every file');
      s.moveIn('zz1.txt');
      A.eq([await later.looks(), later.R.view(id).lastError], [['zz1.txt'], null], how + 'as the rule said: now an old file moved in starts its job again');
    } finally { s.end(); }
  }
  // a file the system would not describe at arming is one without a record too; and one without a created time
  {
    let shut = true;
    const s = await station(['a.txt', 'b.txt'], { fresh: true, fsp: p => Object.assign({}, UNDATED(p), { stat: async f => { if (shut && /b\.txt$/.test(f)) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return UNDATED(p).stat(f); } }) });
    try {
      const up = s.start(), id = await up.make(); shut = false;
      A.eq([await up.looks(), OLDER.test(up.R.view(id).lastError || '')], [[], true], 'a file that was busy while the rule was made starts nothing later, and the rule says so');
      s.drop('a.txt'); s.put('new.txt'); s.put('copied.txt', true);
      A.eq([await up.looks(), OLDER.test(up.R.view(id).lastError || '')], [['new.txt'], true], 'without a created time an old copy cannot be told from it: left alone, and said');
    } finally { s.end(); }
  }
  /* ---- A RECORD THAT IS FULL (5,000 files that fired) drops its oldest entries. Those were the files that were there when the rule was made,
     still in the folder: each one then started a job ---- */
  const ID = 'trg_abcdef012345', FULL = T.SEEN_MAX;
  // a long life: files that came, started their job and were moved out again
  const fill = (row, after, to = FULL) => { for (let i = 0; Object.keys(row).length < to; i++) row[T.fileKey('done' + i + '.txt', { size: 9, mtimeMs: after + i })] = after + i + 1; };
  for (const v016 of [false, true]) {
    const s = await station(['a.txt', 'b.txt'], { fresh: !v016, wrote: 0 }), how = v016 ? 'a record 0.16.0 left full, its oldest already gone: ' : 'a full record: ';
    try {
      const id = v016 ? ID : await s.start().make(), row = s.disk.seen[id];
      A.eq(Object.keys(row).length, v016 ? 0 : 2, how + 'fixture'); fill(row, Date.now()); await wait(30);
      const up = s.start();
      A.eq(await up.looks(), [], how + 'the two old files start nothing');
      s.put('new.txt');
      A.eq([await up.looks(8), Object.keys(s.disk.seen[id]).length], [['new.txt'], FULL + (v016 ? 3 : 1)], how + 'one new file starts one job, and nothing is forgotten yet: a file that is not there now can be back in a moment');
      s.drop('new.txt'); await up.hour(); s.moveIn('moved.txt');
      A.eq([await up.looks(8), Object.keys(s.disk.seen[id]).length], [['moved.txt'], FULL], how + 'a file moved in is new too, whatever its own dates; after an hour the record is as long as it was');
      s.drop('moved.txt'); for (let i = 0; i < 4; i++) { s.put('again.txt'); fs.appendFileSync(s.at('again.txt'), ' '.repeat(i)); await up.looks(2); }
      A.eq([Object.keys(s.disk.seen[id]).length, Object.keys(s.disk.seen[id]).filter(k => /^again/.test(k)).length], [FULL, 4], how + 'a file saved over and over takes the place of files that are gone');
      const later = s.start(), said = () => later.R.view(id).lastError || '';
      A.eq([await later.looks(8), OLDER.test(said())], [[], v016], how + 'nothing starts after a restart either' + (v016 ? ', and the rule still says that these two start no job: ' : '') + said());
      if (v016) {
        // 0.16.0 cannot have told us whether they ever started: they are left alone, and the rule says it and what to do
        fs.appendFileSync(s.at('a.txt'), '!');
        A.eq([await later.looks(8), OLDER.test(said())], [['a.txt!'], true], how + 'one of them saved again starts its job, as the note says');
        s.drop('b.txt'); A.eq([await later.looks(8), said()], [[], ''], how + 'none of them is left: there is nothing to say');
      }
    } finally { s.end(); }
  }
  // the list a folder gives is not always whole (a network drive, a sync): a file out of it for a moment is not gone, and its entry must not go meanwhile
  for (const v016 of [false, true]) {
    let hidden = false; const how = v016 ? 'old files out of the list for a moment, a record of 0.16.0: ' : 'old files out of the list for a moment: ';
    const s = await station(['a.txt', 'b.txt'], { fresh: !v016, wrote: 0, fsp: p => Object.assign({}, p, { readdir: async (...x) => (await p.readdir(...x)).filter(e => !hidden || !/^[ab]\.txt$/.test(e.name)) }) });
    try {
      const id = v016 ? ID : await s.start().make(); fill(s.disk.seen[id], Date.now()); await wait(30);
      const up = s.start(); await up.looks(); hidden = true; s.put('new.txt');
      A.eq(await up.looks(8), ['new.txt'], how + 'the new one starts meanwhile');
      up.asleep(8); await up.looks(); s.put('late.txt');
      A.eq(await up.looks(8), ['late.txt'], how + 'the computer slept a night in that moment, and one more starts');
      hidden = false;
      A.eq([await up.looks(8), OLDER.test(up.R.view(id).lastError || '')], [[], v016], how + 'they are back and start nothing' + (v016 ? ', and the rule says so' : ''));
      s.drop('new.txt', 'late.txt'); s.put('newer.txt');
      A.eq([await s.start().looks(8)], [['newer.txt']], how + 'the same after a restart, and a new file starts its job');
    } finally { s.end(); }
  }
  // a file that is changed and put back as it was, date included, is no new one; and a record that waits for its hour does not grow for ever
  {
    const s = await station([], { fresh: true });
    try {
      const id = await s.start().make(); fill(s.disk.seen[id], Date.now() - 1e6); const up = s.start();
      s.put('a.txt', true); A.eq(await up.looks(8), ['a.txt'], 'the first version starts a job');
      s.put('a.txt'); fs.appendFileSync(s.at('a.txt'), '!'); A.eq(await up.looks(8), ['a.txt!'], 'the second one too');
      s.put('a.txt', true); A.eq(await up.looks(8), [], 'the first one is put back: it had its job');
      fill(s.disk.seen[id], Date.now(), FULL + 1500); const next = s.start(); await next.looks(); s.put('new.txt');
      A.eq([await next.looks(8), Object.keys(s.disk.seen[id]).length], [['new.txt'], FULL], 'far too long a record is cut at once, by files that are gone');
      A.eq(await next.looks(8), [], 'and nothing starts again');
    } finally { s.end(); }
  }
  // the same cut in a moment when the folder's list is short: what this run of StarNet saw there is not forgotten
  {
    let hidden = false;
    const s = await station([], { fresh: true, fsp: p => Object.assign({}, p, { readdir: async (...x) => (await p.readdir(...x)).filter(e => !hidden || !/^[ab]\.txt$/.test(e.name)) }) });
    try {
      s.put('a.txt', true); s.put('b.txt', true); const id = await s.start().make(); fill(s.disk.seen[id], Date.now(), FULL + 1500);
      const up = s.start(); await up.looks(); hidden = true; s.put('new.txt');
      A.eq([await up.looks(8), Object.keys(s.disk.seen[id]).length], [['new.txt'], FULL], 'the list is short while the long record is cut');
      hidden = false; A.eq(await up.looks(8), [], 'the two old files are listed again, and start nothing');
    } finally { s.end(); }
  }
  // a full record lets its oldest entries go while files of a big drop still wait for their turn: each of them gets it, a year-old file moved in too
  {
    const s = await station([], { fresh: true });
    try {
      const id = await s.start().make(), up = s.start(), all = NAMES.map(n => 'new-' + n); await up.looks(); for (const n of all) s.put(n);
      fill(s.disk.seen[id], Date.now() + 1000); const then = s.start(); const began = await then.hour(); for (const n of began) s.drop(n);
      for (let i = 0; i < 12; i++) for (const n of await then.looks(3)) { began.push(n); s.drop(n); }
      A.eq([began.sort(), Object.keys(s.disk.seen[id]).length], [all, FULL], 'the finished ones are moved out, and every file of the drop starts its job');
      s.moveIn('moved.txt'); A.eq([await then.looks(8), then.R.view(id).lastError], [['moved.txt'], null], 'so does an old file that is moved in after that');
    } finally { s.end(); }
  }
  // more files still in the folder than the record is long: none of them is forgotten, also not by a restart
  {
    let extra = [];
    const s = await station(['a.txt', 'b.txt'], { fresh: true, fsp: p => Object.assign({}, p, { readdir: async (...x) => (await p.readdir(...x)).concat(extra.map(name => ({ name, isFile: () => true }))) }) });
    try {
      const id = await s.start().make(), row = s.disk.seen[id]; fill(row, Date.now()); extra = Object.keys(row).map(T.nameOfKey).filter(n => /^done/.test(n)); await wait(30);
      const up = s.start(); s.put('c-new.txt');
      A.eq([await up.looks(8), Object.keys(s.disk.seen[id]).length], [['c-new.txt'], FULL + 1], 'every file of a full record is still there: the new one starts its job and nothing is forgotten');
      extra = extra.slice(0, 10);
      A.eq([await s.start().looks(8), Object.keys(s.disk.seen[id]).length], [[], FULL + 1], 'after a restart nothing starts');
      const next = s.start(); await next.hour(); s.put('c-new.txt'); fs.appendFileSync(s.at('c-new.txt'), '!');
      A.eq([await next.looks(8), Object.keys(s.disk.seen[id]).length], [['c-new.txt!'], FULL], 'and once files have left, the record is short again');
      // resumed: the files there are written down again, and what has left goes first
      A.eq([await next.again(id), await next.looks(8), Object.keys(s.disk.seen[id]).length, ['a.txt', 'b.txt', 'c-new.txt'].every(n => Object.keys(s.disk.seen[id]).some(k => T.nameOfKey(k) === n))], [true, [], FULL, true], 'PAUSE, then RESUME: nothing starts, and the files in the folder are all on record');
    } finally { s.end(); }
  }
  A.report('trigger-folder-upgrade.test');
})().catch(e => { console.log('FAIL: trigger-folder-upgrade.test threw - ' + (e && e.stack || e)); process.exit(1); });
