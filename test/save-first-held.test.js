/* node test/save-first-held.test.js — A RESTORE POINT IS TRUSTED ONLY FOR THE BYTES IT HOLDS (independent read of the release hold, 2026-12-23).
   "A restore point was saved" says nothing about a file it leaves out: one a .gitignore lists, an upload, a kept copy, a file nobody committed
   inside a cloned repository. Those were replaced and gone. And whatever took its time before the write (the copy, Git) is
   followed by one more look: a stop or an edit of that moment is never written over. */
'use strict';
const A = require('./_assert.js');
const { job, lifted, BASE, fails, runGit, fs, path } = require('./helpers/save-first-job.js');
const { execFileSync } = require('node:child_process');
const wait = ms => new Promise(r => setTimeout(r, ms));
const bytesKept = (j, want) => j.kept().includes(want);

(async () => {
  A.ok(lifted, 'the station\'s checkpointMutation is found in sidecar/index.js');
  await Promise.all([
    ...[['gitignored', 'out/'], ['an upload', '.attachments/'], ['a kept copy', 'kept-originals/'], ['uncommitted in a cloned repository', 'site/']].map(([kind, dir]) => (async () => {
      const j = job(runGit);
      if (kind === 'gitignored') j.put('.gitignore', 'out/\n');
      if (dir === 'site/') {
        const site = path.join(j.home, 'site'), git = (...a) => execFileSync('git', a, { cwd: site, stdio: 'ignore' });
        fs.mkdirSync(site); git('init', '-q'); j.put('site/README.md', 'x'); git('add', '-A'); git('-c', 'user.name=a', '-c', 'user.email=a@b', 'commit', '-qm', 'i');
      }
      j.put(dir + 'notes.md', 'ORIGINAL words'); j.put(dir + 'plan.md', 'ORIGINAL plan'); j.put(dir + 'take.mp3', 'ORIGINAL take');
      const w = await j.write(dir + 'notes.md', 'by the agent');
      A.ok(j.points().length > 0, kind + ': a restore point was saved');
      A.ok(bytesKept(j, 'ORIGINAL words') && /kept-originals/.test(w.content), kind + ': it does not hold this file, so the original is copied first and the agent is told');
      await j.patch('*** Delete File: ' + dir + 'plan.md');
      A.ok(bytesKept(j, 'ORIGINAL plan') && !j.has(dir + 'plan.md'), kind + ': a deleted file too');
      await j.speak(dir + 'take.mp3');
      A.eq([j.get(dir + 'take.mp3'), j.get(dir + 'take-2.mp3')], ['ORIGINAL take', 'new take'], kind + ': a clip goes beside the one nothing holds');
      const n = j.kept().length; await j.write(dir + 'notes.md', 'by the agent, again');
      A.eq(j.kept().length, n, kind + ': what the agent itself wrote last is not copied');
    })()),
    (async () => {   // held: nothing is copied, whatever the name looks like
      const j = job(runGit);
      const names = ['plain/notes.md', 'plain/with space & (brackets) [1].md', 'plain/über-naïve-日本.md', 'plain/:(top)x.md'.replace(/:/g, process.platform === 'win32' ? '' : ':'), 'plain/empty.md'];
      for (const n of names) j.put(n, n.endsWith('empty.md') ? '' : 'ORIGINAL ' + n);
      for (const n of names) A.ok(!/kept-originals/.test((await j.write(n, 'by the agent')).content), 'held: no copy of ' + n);
      A.eq(j.kept(), [], 'held: a restore point holds them all');
      const point = j.points()[0].id;
      A.eq([await j.store.holds('hero', point, path.join(j.home, names[0]), Buffer.from('ORIGINAL ' + names[0])), await j.store.holds('hero', point, path.join(j.home, names[0]), Buffer.from('other bytes')),
        await j.store.holds('hero', point, path.join(j.home, 'nowhere.md'), Buffer.from('x')), await j.store.holds('hero', 'f'.repeat(40), path.join(j.home, names[0]), Buffer.from('x')), await j.store.holds('hero', point, path.join(BASE, 'outside.md'), Buffer.from('x'))],
      [true, false, false, false, false], 'held: asked by path and bytes');
    })(),
    ...['stop', 'edit', 'stop a patch', 'edit under a patch'].map(what => (async () => {   // while the original is copied away
      const ac = new AbortController(); let reached; const at = new Promise(r => { reached = r; });
      const slow = async (a, b) => { if (/kept-originals/.test(b)) { reached(); await wait(500); } return fs.promises.rename(a, b); };
      const j = job((a, x) => (a.includes('add') ? Promise.resolve({ code: -1, stdout: '', stderr: 'made to fail' }) : runGit(a, x)), { signal: ac.signal, fsp: { rename: slow } });
      j.put('notes.md', 'ORIGINAL'); j.put('second.md', 'SECOND');
      const patch = /patch/.test(what), run = fails(patch ? j.patch('*** Delete File: notes.md\n*** Delete File: second.md') : j.write('notes.md', 'by the agent'));
      await at; await wait(50);
      if (/stop/.test(what)) ac.abort(); else j.put('notes.md', 'EDITED BY HAND just now');
      const said = await run; await wait(700);
      A.eq([j.get('notes.md'), j.get('second.md')], [/stop/.test(what) ? 'ORIGINAL' : 'EDITED BY HAND just now', 'SECOND'], what + ' while the original is copied: nothing is written after it');
      A.ok(/nothing was (changed|written)/.test(said), what + ': and the answer says so (' + said + ')');
    })()),
    (async () => {   // a command soon after the last restore point: a big folder is not read again, and the agent is told what that means
      const j = job(runGit); j.put('notes.md', 'first words');
      const first = await j.sh('echo a');
      A.ok(!/restore point/.test(first.content), 'command: the first one has its restore point');
      let slow = true; const k = job(async (a, x) => { if (slow && a.includes('add')) k.skip(20000); return runGit(a, x); });   // a folder that takes 20 s
      k.put('notes.md', 'first words'); await k.sh('echo a'); await k.sh('echo a'); slow = false; const before = k.points().length;
      k.put('notes.md', 'words typed after that'); k.skip(30000);
      const soon = await k.sh('echo b');
      A.eq(k.points().length, before, 'command: a folder that took 20 s is not read again 30 s later');
      A.ok(/^\[restore point: the newest one of this folder is \d+ s old[^\]]*RESTORE\]\n/.test(soon.content) && /b/.test(soon.content), 'command: it says how old the net is (' + soon.content.split('\n')[0] + ')');
      k.skip(400000); const later = await k.sh('echo c');
      A.ok(k.points().length === before + 1 && !/restore point/.test(later.content), 'command: later a new one is made, and nothing is said');
    })(),
    (async () => {   // a name as long as the disk takes
      const j = job(runGit), long = 'v'.repeat(246) + '.mp3', note = 'n'.repeat(250) + '.md';
      await j.speak(long); A.eq(j.get(long), 'new take', 'long name: the paid clip is saved');
      j.put(long, 'approved take'); await j.write('x.md', 'x');
      if (process.platform === 'win32') {   // "a:b" would go into a hidden part of a file called a
        const no = await fails(j.speak('Episode 1: intro.mp3'));
        A.ok(/Nothing was made: choose another name/.test(no) && !j.has('Episode 1'), 'a name Windows cannot hold: said before anything is paid for (' + no + ')');
      }
      const k = job((a, x) => (a.includes('add') ? Promise.resolve({ code: -1, stdout: '', stderr: 'made to fail' }) : runGit(a, x)));
      k.put(long, 'approved take'); k.put(note, 'ORIGINAL');
      await k.speak(long);
      const clips = fs.readdirSync(k.home).filter(n => n.endsWith('.mp3'));
      A.eq([k.get(long), clips.length, clips.some(n => k.get(n) === 'new take')], ['approved take', 2, true], 'long name: with no restore point the clip goes beside it');
      await k.write(note, 'by the agent'); A.eq([k.get(note), k.kept()], ['by the agent', ['ORIGINAL']], 'long name: and an original is copied');
    })()
  ]);
  fs.rmSync(BASE, { recursive: true, force: true });
  A.report('save-first-held.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
