/* node test/save-first-held.test.js — A RESTORE POINT IS TRUSTED ONLY FOR THE BYTES IT HOLDS (independent read of the release hold, 2026-12-23).
   "A restore point was saved" says nothing about a file it leaves out: one a .gitignore lists, an upload, a kept copy, a file nobody committed
   inside a cloned repository. Those were replaced and gone. And whatever took its time before the write (the copy, Git) is
   followed by one more look: a stop or an edit of that moment is never written over.
   Second read, same day: a call that leaves the original in the file (an append, a write of the same bytes) made the next one replace it
   without a copy; an append rewrote the whole file, so a full disk cost it; and a render asked about one of two files of its name. */
'use strict';
const A = require('./_assert.js');
const { job, lifted, BASE, fails, runGit, fs, path } = require('./helpers/save-first-job.js');
const { execFileSync } = require('node:child_process');
const wait = ms => new Promise(r => setTimeout(r, ms));
const bytesKept = (j, want) => j.kept().includes(want);
const noPoint = (a, x) => (a.includes('add') ? Promise.resolve({ code: -1, stdout: '', stderr: 'made to fail' }) : runGit(a, x));
const FULL = () => Object.assign(new Error('ENOSPC: no space left on device, write'), { code: 'ENOSPC' });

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
    })(),
    ...['gitignored', 'no restore point'].flatMap(kind => [
      ['append', 'one\n', j => j.append('out/notes.md', 'two\n'), 'one\ntwo\n'],
      ['write of the same bytes', 'one\n', j => j.write('out/notes.md', 'one\n'), 'one\n'],
      ['write that only adds', 'one\n', j => j.write('out/notes.md', 'one\ntwo\n'), 'one\n'],
      ['patch that only adds', 'one\n', j => j.patch('*** Update File: out/notes.md\n@@\n one\n+two'), 'one\n']
    ].map(([first, original, call, want]) => (async () => {   // the original is still in the file after the first call: the second one must not lose it
      const j = job(kind === 'gitignored' ? runGit : noPoint);
      if (kind === 'gitignored') j.put('.gitignore', 'out/\n');
      j.put('out/notes.md', original);
      const a = await call(j), b = await j.write('out/notes.md', 'by the agent');
      A.eq([j.get('out/notes.md'), j.kept()], ['by the agent', [want]], kind + ', ' + first + ', then a write: one copy holds every byte the agent did not write');
      A.ok(/kept-originals/.test(a.content + b.content), kind + ', ' + first + ': and the agent is told where');
      await j.append('out/notes.md', ', more'); await j.write('out/notes.md', 'again');
      A.eq(j.kept(), [want], kind + ', ' + first + ': what the agent itself wrote since is not copied');
      await j.append('out/own.md', 'started by the agent\n'); await j.append('out/own.md', 'and more\n'); await j.write('out/own.md', 'done');
      A.eq(j.kept(), [want], kind + ', ' + first + ': nor a file it built up itself');
    })())),
    (async () => {   // the disk fills up in the middle of the call
      let left = 0;   // how many of the bytes still go on the disk
      const cut = async (p, b, flag) => { await fs.promises.writeFile(p, Buffer.from(b).subarray(0, left), { flag }); throw FULL(); };
      const only = (j2, name) => p => path.resolve(String(p)) === path.join(j2.home, name);
      let mine = () => false;
      const j = job(noPoint, { fsp: { writeFile: (p, b, o) => (mine(p) ? cut(p, b, 'w') : fs.promises.writeFile(p, b, o)), appendFile: (p, b, o) => (mine(p) ? cut(p, b, 'a') : fs.promises.appendFile(p, b, o)) } });
      const long = 'ORIGINAL words\n'.repeat(4000); j.put('log.md', long); mine = only(j, 'log.md');
      const none = await fails(j.append('log.md', 'one more line\n'));
      A.eq([j.get('log.md') === long, /ENOSPC.*The 60000 bytes it held before are unchanged, and nothing was added\./.test(none)], [true, true], 'full disk: an append costs nothing, and says what is there (' + none + ')');
      left = 4; const some = await fails(j.append('log.md', 'one more line\n'));
      A.eq([j.get('log.md') === long + 'one ', /unchanged, and it now ends with the first 4 of the 14 bytes of your text\. fs\.read its end and add only what is missing\./.test(some)], [true, true], 'full disk: an append cut short keeps what was there, and says how far it got (' + some + ')');
      j.put('new.md', ''); mine = only(j, 'new.md'); left = 0;
      A.ok(/It held nothing before, and nothing was added\./.test(await fails(j.append('new.md', 'x'))), 'full disk: an empty file too');
      j.put('plan.md', long); mine = only(j, 'plan.md'); left = 4096;
      const gone = await fails(j.write('plan.md', 'by the agent '.repeat(900)));
      A.ok(j.get('plan.md').length === 4096 && bytesKept(j, long) && /ENOSPC.*saved a copy of it first: .*kept-originals.plan-/s.test(gone), 'full disk: a write cut short names the copy it made (' + gone.slice(0, 90) + ' ... ' + gone.split('\n').pop() + ')');
      j.put('tasks.md', 'ORIGINAL tasks'); mine = only(j, 'tasks.md'); left = 3;
      const torn = await fails(j.patch('*** Update File: tasks.md\n@@\n-ORIGINAL tasks\n+done'));
      A.ok(bytesKept(j, 'ORIGINAL tasks') && /ENOSPC.*kept-originals.tasks-/s.test(torn), 'full disk: a patch too (' + torn.split('\n').pop() + ')');
    })(),
    (async () => {   // restore points for file edits switched off: no copy either, which is what the RESTORE lane says then (test/rewind-health.test.js)
      const j = job(noPoint, { off: true }); j.put('notes.md', 'ORIGINAL'); const w = await j.write('notes.md', 'by the agent');
      A.eq([j.kept(), /kept-originals/.test(w.content), j.get('notes.md')], [[], false, 'by the agent'], 'switched off: replaced as ever, and no copy is claimed');
    })(),
    (async () => {   // an append adds bytes and touches none: whatever the file's encoding or line ends
      const j = job(noPoint), file = path.join(j.home, 'old.txt'), was = Buffer.from([0xfd, 0xfe, 0x41, 0, 200, 13, 10, 0xe9]);
      j.put('old.txt', was); const r = await j.append('old.txt', 'über\r\n');
      A.eq(fs.readFileSync(file).toString('hex'), Buffer.concat([was, Buffer.from('über\r\n')]).toString('hex'), 'append: the bytes that were there are the same ones after it');
      A.ok(/^Appended to old\.txt \(\+7 bytes, now 15\)\.\n\[mutation receipt: read-back-verified; attempted 7 bytes; written 7; verified 7;/.test(r.content), 'append: the receipt says what was added (' + r.content.split('\n')[1] + ')');
    })(),
    (async () => {   // a file of UTF-16 text goes on in UTF-16, and one that is cut off inside a character is left alone
      const j = job(noPoint), file = path.join(j.home, 'log.txt'), text = 'line one\r\nline two', more = ' über 👍\n', le = s => Buffer.from(s, 'utf16le'), be = s => le(s).swap16();
      for (const [name, as] of [['UTF-16', le], ['UTF-16, high byte first', be]]) {
        fs.writeFileSync(file, as('\ufeff' + text)); const r = await j.append('log.txt', more);
        A.eq(fs.readFileSync(file).toString('hex'), as('\ufeff' + text + more).toString('hex'), name + ': the added text is readable, and the mark stands once');
        A.ok(/^Appended to log\.txt \(\+18 bytes of UTF-16 text, as the file is, now 56\)\.\n\[mutation receipt: read-back-verified; attempted 18 bytes; written 18; verified 18;/.test(r.content), name + ': and the receipt says so (' + r.content.split('\n')[0] + ')');
      }
      const half = Buffer.concat([le('\ufeff' + text), Buffer.from([0x41])]); fs.writeFileSync(file, half);
      const no = await fails(j.append('log.txt', more));
      A.eq([no, fs.readFileSync(file).equals(half)], ['nothing was added: log.txt is UTF-16 text that ends in half a character, so anything added after it could not be read. Put your text in a new file.', true], 'UTF-16 cut off inside a character: nothing is added, and it says why');
    })(),
    (async () => {   // a mutation that changed nothing wrote nothing, whatever the file holds
      const shut = async () => { throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' }); };
      const j = job(noPoint, { fsp: { appendFile: shut } }); j.put('ro.md', 'ORIGINAL');
      A.ok(/The 8 bytes it held before are unchanged, and nothing was added\. \[mutation receipt: failed; attempted 2 bytes; written 0; verified 0;/.test(await fails(j.append('ro.md', 'xy'))), 'an append that added nothing says written 0');
      const k = job(noPoint, { fsp: { writeFile: (f, ...x) => (/ro\.md$/.test(String(f)) ? shut() : fs.promises.writeFile(f, ...x)) } }); k.put('ro.md', 'ORIGINAL');
      A.ok(/\[mutation receipt: failed; attempted 3 bytes; written 0; verified 0;/.test(await fails(k.write('ro.md', 'new'))), 'so does a write that left the file as it was');
      const cut = job(noPoint, { fsp: { appendFile: async (f, b) => { await fs.promises.appendFile(f, b.subarray(0, 3)); await shut(); } } }); cut.put('log.md', 'ORIGINAL');
      A.ok(/\[mutation receipt: partially-applied; attempted 9 bytes; written 3; verified 0;/.test(await fails(cut.append('log.md', 'more text'))), 'an append cut short says how much of it is there');
    })(),
    ...[['cut.mp4'], ['cut.fcpxml', 'cut.mp4'], ['Cut.MP4', 'cut.txt'], ['cut'], ['cut00086400.exr'], ['cut_00086400.exr'], ['Cafe\u0301 1.mp4']].map(names => (async () => {   // Resolve picks the ending of a render itself
      const { EventEmitter } = require('node:events'), Resolve = require('../sidecar/tools/builtin/resolve.js');
      const j = job(runGit), asked = []; j.put('.gitignore', '*.mp4\n*.MP4\n*.exr\ncut\n'); for (const n of names) j.put('renders/' + n, 'FINISHED ' + n);
      const spawn = (cmd, args) => {
        const c = new EventEmitter(), probe = args.join(' ').includes('sys.version_info[0]'); c.stdout = new EventEmitter(); c.stderr = new EventEmitter(); c.stdin = { write() {}, end() {}, on() {} }; c.kill = () => {};
        if (!probe) asked.push(args[args.length - 1]);
        setImmediate(() => { c.stdout.emit('data', Buffer.from(probe ? '3\n' : made._internals.OUT_MARK + JSON.stringify({ ok: true, reachable: true, job_id: 'j1' }) + '\n')); c.emit('exit', 0); c.emit('close', 0); });
        return c;
      };
      const made = Resolve.makeResolveTools({ fsp: fs.promises, pathMod: path, root: path.dirname(j.home), envFor: () => ({}), platform: 'linux', spawn });
      const render = name => made.tools.find(t => t.name === 'resolve_control').run({ action: 'render', name }, { agentId: 'hero', surface: 'interactive', emit() {}, checkpointMutation: j.checkpointMutation });
      const no = await fails(render(/^Caf/.test(names[0]) ? 'Caf\u00e9 1' : 'cut'));
      A.ok(asked.length === 0 && /^nothing was rendered: (cut(_?\d+\.exr|\.mp4)?|Cafe\u0301 1\.mp4) is already in renders and no restore point holds it/i.test(no), 'render beside ' + names.join(' and ') + ': nothing is sent (' + no + ')');
      j.put('renders/other.fcpxml', 'x'); j.put('renders/other.txt', 'y'); await render('other');
      A.eq(asked.length, 1, 'render: files a restore point holds do not stop it');
      for (const n of ['take-2.mp4', 'take 2.mp4', 'take_2.mp4', 'takes.mp4', '2take.mp4', 'take2.mp4', 'take_2024.mp4', 'take12.mov.mp4']) j.put('renders/' + n, 'FINISHED'); const other = await fails(render('take'));
      A.eq([asked.length, other], [2, ''], 'render: nor do films of another name, a number behind it included (take2, Episode 12 beside Episode 1)');
    })())
  ]);
  fs.rmSync(BASE, { recursive: true, force: true });
  A.report('save-first-held.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
