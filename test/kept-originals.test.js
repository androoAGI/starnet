'use strict';
/* node test/kept-originals.test.js: what stays in kept-originals (0.17 release hold).

   A file no restore point holds (one git ignores, for example) is copied to kept-originals before an agent's file tool replaces it. A job that writes
   the same report every day made one more copy every day, for ever. Now the first copy stays, because it can be the person's own version,
   with the newest five of the later ones. Only copies this station wrote go, and nothing else in that folder is touched. The real file tools. */
const A = require('./_assert.js');
const fs = require('node:fs'), fsp = require('node:fs/promises'), os = require('node:os'), path = require('node:path');
const { makeFsTools } = require('../sidecar/tools/builtin/fs.js');
const { keepOriginal } = require('../sidecar/save-first.js');
const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-kept-'))), home = path.join(ROOT, 'hero'), dir = path.join(home, 'kept-originals');
const put = (f, words) => { fs.mkdirSync(path.dirname(path.join(home, f)), { recursive: true }); fs.writeFileSync(path.join(home, f), words); };
const kept = () => fs.readdirSync(dir).filter(f => fs.statSync(path.join(dir, f)).isFile()).map(f => fs.readFileSync(path.join(dir, f), 'utf8')).sort();
const ctx = { agentId: 'hero', checkpointMutation: async () => ({ missed: 'failed' }) };
// each write is a job of its own: a fresh set of tools remembers nothing of the one before
const write = (f, content, over) => makeFsTools({ fsp: Object.assign({}, fsp, over), pathMod: path, root: ROOT }).writeTool.run({ path: f, content }, ctx).then(r => r.content);

(async () => {
  try {
    put('out/report.html', 'by the person');
    for (let day = 1; day <= 12; day++) await write('out/report.html', 'day ' + String(day).padStart(2, '0'));
    A.eq(kept(), ['by the person', 'day 07', 'day 08', 'day 09', 'day 10', 'day 11'], 'twelve days of one report: the first copy and the newest five');
    A.ok(fs.readdirSync(dir).some(f => /^report-first-/.test(f)), 'the name says which one is the first');

    // a file of the same name in another folder is another file
    put('site/report.html', 'the other one');
    for (let day = 1; day <= 8; day++) await write('site/report.html', 'site ' + day);
    A.eq(kept(), ['by the person', 'day 07', 'day 08', 'day 09', 'day 10', 'day 11', 'site 3', 'site 4', 'site 5', 'site 6', 'site 7', 'the other one'], 'each has its own first copy and its own newest five');

    // an old version that comes back and is replaced again is relied on now, so it is the newest
    put('out/report.html', 'day 07'); const said = await write('out/report.html', 'day 13');
    A.ok(fs.readFileSync(path.join(home, /kept-originals\/(report-[^\]]+)/.exec(said)[0]), 'utf8') === 'day 07', 'the agent is told where that version is');
    await write('out/report.html', 'day 14');
    A.eq(kept().filter(w => /^(day|by)/.test(w)), ['by the person', 'day 07', 'day 09', 'day 10', 'day 11', 'day 13'], 'and it stays while older ones go');
    put('out/report.html', 'by the person'); await write('out/report.html', 'day 15');
    A.eq(kept().filter(w => w === 'by the person').length, 1, 'the first version is not copied twice');

    // what is not ours, or was changed since, stays
    const copyOf = words => fs.readdirSync(dir).find(f => fs.readFileSync(path.join(dir, f), 'utf8') === words);
    const theirs = copyOf('day 09'); fs.writeFileSync(path.join(dir, theirs), 'day 09, with my notes');
    fs.writeFileSync(path.join(dir, 'report-mine.html'), 'mine'); fs.writeFileSync(path.join(dir, 'report-0123456789ab.html'), 'named alike'); fs.mkdirSync(path.join(dir, 'my folder'));
    fs.writeFileSync(path.join(dir, theirs.replace(/[0-9a-f]{12}\.html$/, 'ffffffffffff.html')), 'named the same way');
    for (let day = 16; day <= 24; day++) await write('out/report.html', 'day ' + day);
    A.eq(['day 09, with my notes', 'mine', 'named alike', 'named the same way'].filter(w => !kept().includes(w)), [], 'a copy somebody changed and files somebody else put there are never dropped');
    A.ok(fs.existsSync(path.join(dir, 'my folder')), 'nor is a folder');
    A.eq(kept().filter(w => /^day \d\d$/.test(w)), ['day 19', 'day 20', 'day 21', 'day 22', 'day 23'], 'and the newest five are five real copies');

    // a copy that cannot be deleted costs nothing; the change goes on
    const locked = await write('out/report.html', 'day 25', { unlink: async f => { if (/kept-originals/.test(f)) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return fsp.unlink(f); } });
    A.ok(/saved a copy of it first/.test(locked) && kept().filter(w => /^day \d\d$/.test(w)).length === 6, 'one that is open elsewhere stays until the next time');
    // the same version again on a disk that takes nothing more: the copy that is there is enough
    put('out/report.html', 'day 23');
    A.ok(/saved a copy of it first/.test(await write('out/report.html', 'day 26', { rename: async (a, b) => { if (/kept-originals/.test(b)) throw Object.assign(new Error('full'), { code: 'ENOSPC' }); return fsp.rename(a, b); } })), 'a version already kept needs no room');

    // the clock ran a year ahead and was put right: the copies of that time are still older than the ones made since
    put('plan.md', 'plan 0'); for (let n = 1; n <= 6; n++) await write('plan.md', 'plan ' + n);
    const ahead = new Date(Date.now() + 365 * 864e5), plans = () => kept().filter(w => /^plan/.test(w)), files = () => fs.readdirSync(dir).filter(f => /^plan-/.test(f));
    for (const [i, f] of files().entries()) fs.utimesSync(path.join(dir, f), ahead, new Date(+ahead + Number(/\d+/.exec(fs.readFileSync(path.join(dir, f), 'utf8'))[0]) * 1000));
    const seen = []; for (let n = 7; n <= 10; n++) { await write('plan.md', 'plan ' + n); seen.push(plans().join()); }
    A.eq(seen, [['plan 0', 'plan 2', 'plan 3', 'plan 4', 'plan 5', 'plan 6'], ['plan 0', 'plan 3', 'plan 4', 'plan 5', 'plan 6', 'plan 7'], ['plan 0', 'plan 4', 'plan 5', 'plan 6', 'plan 7', 'plan 8'], ['plan 0', 'plan 5', 'plan 6', 'plan 7', 'plan 8', 'plan 9']].map(x => x.join()), 'after the clock is put right the oldest go, in their order, not the new ones');

    // the same with only two copies of that time: the ones that follow are newer from the first one on
    put('few.md', 'few 0'); for (let n = 1; n <= 3; n++) await write('few.md', 'few ' + n);
    for (const f of fs.readdirSync(dir).filter(x => /^few-/.test(x))) fs.utimesSync(path.join(dir, f), ahead, ahead);
    for (let n = 4; n <= 9; n++) await write('few.md', 'few ' + n);
    A.eq(kept().filter(w => /^few/.test(w)), ['few 0', 'few 4', 'few 5', 'few 6', 'few 7', 'few 8'], 'also when there were only a few of them');

    // a copy somebody changed is not written over when that same version is kept again, the first copy included
    for (const [version, where] of [['plan 8', /^plan-(?!first)/], ['plan 0', /^plan-first-/]]) {
      const f = files().find(x => where.test(x) && fs.readFileSync(path.join(dir, x), 'utf8') === version);
      for (const notes of [' with my notes', ' with more notes']) {
        const mine = files().find(x => fs.readFileSync(path.join(dir, x), 'utf8') === version); fs.appendFileSync(path.join(dir, mine), notes);
        put('plan.md', version); const told = /kept-originals\/(plan-[^\]]+)/.exec(await write('plan.md', 'plan ' + version + ' again' + notes));
        A.eq([told && fs.readFileSync(path.join(home, told[0]), 'utf8'), fs.readFileSync(path.join(dir, mine), 'utf8')], [version, version + notes], version + ': the copy somebody changed stays as they left it, and the version is kept under another name');
      }
      A.ok(fs.readFileSync(path.join(dir, f), 'utf8') === version + ' with my notes', 'and the first of them is still theirs');
    }

    // two that keep the same file at the same moment: each copy is there when its caller goes on
    const abs = path.join(home, 'edits', 'cut.fcpxml'), saw = [];
    await Promise.all(Array.from({ length: 5 }, async (_, i) => { const at = await keepOriginal({ fsp, pathMod: path, jail: home, abs, bytes: Buffer.from('cut ' + (i % 3)) }); saw.push(fs.readFileSync(path.join(home, at), 'utf8') === 'cut ' + (i % 3)); }));
    A.eq([saw, kept().filter(w => /^cut/.test(w)), fs.readdirSync(dir).filter(f => /^cut-first-/.test(f)).length], [[true, true, true, true, true], ['cut 0', 'cut 1', 'cut 2'], 1], 'and only one of them is the first');
  } finally { fs.rmSync(ROOT, { recursive: true, force: true }); }
  A.report('kept-originals.test');
})().catch(e => { console.log('FAIL: kept-originals.test threw - ' + (e && e.stack || e)); process.exit(1); });
