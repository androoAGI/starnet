/* node test/save-first-restore.test.js — THE ORIGINAL CAN BE BROUGHT BACK (release review 2026-12-23, "a safe restore point"). Real Git, the real
   store, the real file and picture tools, and the station's own checkpointMutation, lifted out of sidecar/index.js: a job
   overwrites a file under a restore point that works, one that is slow and one that fails, and the first bytes are then
   restored or read back from the kept copy. The rules one by one, on a fake clock: test/save-first.test.js. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const { makeCheckpointStore } = require('../sidecar/checkpoint-store.js');
const { runGit } = require('./helpers/checkpoint-rows.js');
const { makeFsTools } = require('../sidecar/tools/builtin/fs.js');
const { makeVoiceTools } = require('../sidecar/tools/builtin/voice.js');
const { makeShellTool } = require('../sidecar/tools/builtin/shell.js');
const { readSidecarIndex } = require('./helpers/source.js');
const saveFirst = require('../sidecar/save-first.js');
const index = readSidecarIndex();
const lifted = /checkpointMutation: (require\('\.\/save-first\.js'\)\.oneAtATime\([\s\S]+?\n    \}, \{ now: \(\) => performance\.now\(\) \}\)),/.exec(index);
const BASE = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-save-restore-')));
let made = 0;

// one job of one agent, as runOnceCore builds it. git: what happens to each Git call; skip(ms) moves the job's clock on
function job(git, opts) {
  const root = path.join(BASE, 'w' + (++made)), home = path.join(root, 'hero'); fs.mkdirSync(home, { recursive: true });
  const o = opts || {}, events = []; let ahead = 0, turn = 1, stamp = 1700000000000;
  const store = makeCheckpointStore({ fs, pathMod: path, root, runGit: (a, x) => git(a, x), clock: { now: () => (stamp += 5) }, keep: 50 });
  const performance = { now: () => Date.now() + ahead };
  const names = { require: () => saveFirst, CHECKPOINTS_ENABLED: o.off !== true, executionEnvironment: { forAgent: () => null }, agentId: 'hero', fsJail: { safeAgentId: a => a }, path, WORKSPACES: root,
    checkpointPathInside: (p, base) => p === base || p.startsWith(base + path.sep), checkpointPermanentRoot: () => null, execution: { checkpointTurn: () => turn, advanceCheckpoint: () => { turn++; } },
    mutationTries: saveFirst.makeTries({ now: performance.now }), checkpointStore: store, emit: (n, p) => events.push([n, p]), runId: 'r1', failNote: () => {}, performance };
  const checkpointMutation = new Function(...Object.keys(names), 'return ' + lifted[1])(...Object.values(names));
  const ctx = { agentId: 'hero', surface: 'interactive', emit: (n, p) => events.push([n, p]), checkpointMutation };
  const f = makeFsTools({ fsp, pathMod: path, root }), voice = makeVoiceTools({ fsp, pathMod: path, root, synth: async () => ({ ok: true, buf: Buffer.from('new take'), ext: 'mp3' }) }).generateTool;
  const shell = makeShellTool({ spawn: require('node:child_process').spawn, fs, pathMod: path, root }).execTool;
  return { store, events, checkpointMutation, home, skip: ms => { ahead += ms; }, put: (n, b) => fs.writeFileSync(path.join(home, n), b), get: n => fs.readFileSync(path.join(home, n), 'utf8'), has: n => fs.existsSync(path.join(home, n)),
    write: (p, content) => f.writeTool.run({ path: p, content }, ctx), read: p => f.readTool.run({ path: p }, ctx), edit: (p, find, replace) => f.editTool.run({ path: p, find, replace }, ctx),
    speak: p => voice.run({ text: 'hello', path: p }, ctx), sh: cmd => shell.run({ cmd }, ctx), points: () => store.list('hero').snapshots,
    kept: () => { const d = path.join(home, 'kept-originals'); return fs.existsSync(d) ? fs.readdirSync(d).map(n => fs.readFileSync(path.join(d, n), 'utf8')).sort() : []; } };
}
const fails = async p => { try { await p; return ''; } catch (e) { return e.message; } };

(async () => {
  A.ok(lifted, 'the station\'s checkpointMutation is found in sidecar/index.js');
  await Promise.all([
    (async () => {   // it works: every version the job replaced can be restored, a hand edit between two writes too (26c)
      const j = job(runGit); j.put('notes.md', 'original'); j.put('take.mp3', 'approved take');
      const w = await j.write('notes.md', 'by the agent');
      A.ok(!/no restore point/.test(w.content) && !j.kept().length, 'works: nothing is copied and nothing is said');
      j.put('notes.md', 'edited by hand'); await j.read('notes.md');
      await j.write('notes.md', 'by the agent again');
      await j.speak('take.mp3'); A.eq(j.get('take.mp3'), 'new take', 'works: a clip is replaced once a restore point holds the old one');
      const versions = [];
      for (const p of j.points()) { const back = await j.store.restoreDetailed('hero', p.id); if (back.ok) versions.push(j.get('notes.md') + ' | ' + j.get('take.mp3')); }
      for (const want of ['original | approved take', 'edited by hand | approved take', 'by the agent again | approved take']) A.ok(versions.includes(want), 'works: RESTORE brings back "' + want + '" (' + JSON.stringify(versions) + ')');
    })(),
    (async () => {   // it is slow: 61 s and still running (Git really stands still; the clock is moved on)
      let open, held = new Promise(r => { open = r; }), begun; const inGit = new Promise(r => { begun = r; });
      const j = job(async (a, x) => { if (a.includes('add')) { begun(); await held; } return runGit(a, x); });
      j.put('notes.md', 'original'); j.put('take.mp3', 'approved take');
      await j.speak('first.mp3'); await inGit;   // a new clip returns while its restore point still runs
      A.eq(j.get('first.mp3'), 'new take', 'slow: a new clip does not wait for it');
      j.skip(61000);
      const w = await j.write('notes.md', 'by the agent');
      A.eq([j.get('notes.md'), j.kept()], ['by the agent', ['original']], 'slow: the write goes on after its wait, and the original is kept first');
      A.ok(/kept-originals/.test(w.content), 'slow: the agent is told');
      // a command waits up to 110 s for it; only that wait is cut short here
      j.skip(60000); const later = global.setTimeout; let waits = 0;
      global.setTimeout = (fn, ms, ...a) => later(fn, ms > 105000 && ms <= 110000 ? (waits++, 50) : ms, ...a);
      const cmd = await fails(j.sh('echo overwritten> notes.md')); global.setTimeout = later;
      A.eq(waits, 1, 'slow: a command waits as long as its own time can be held');
      A.ok(/still saving a restore point.*nothing was run/.test(cmd) && j.get('notes.md') === 'by the agent', 'slow: a command that could destroy anything is not started (' + cmd + ')');
      open(); held = null;
      for (let i = 0; i < 400 && !j.points().length; i++) await new Promise(r => setTimeout(r, 50));
      await j.write('notes.md', 'by the agent, later');   // the follow-up write
      A.eq(j.kept(), ['original'], 'slow: once a restore point works again nothing more is copied');
      for (const p of j.points()) { await j.store.restoreDetailed('hero', p.id); A.eq(j.kept(), ['original'], 'slow: no RESTORE takes the kept original away (' + j.get('notes.md') + ')'); }
      const files = await runGit(['--git-dir', path.join(path.dirname(j.home), '.checkpoints', 'hero', 'git'), 'log', '--all', '--name-only', '--format=']);
      A.ok(files.code === 0 && /notes\.md/.test(files.stdout) && !/kept-originals/.test(files.stdout), 'slow: kept copies are never part of a restore point');
    })(),
    (async () => {   // it fails
      let broken = true;
      const j = job((a, x) => (broken && a.includes('add') ? Promise.resolve({ code: -1, stdout: '', stderr: 'made to fail' }) : runGit(a, x)));
      j.put('notes.md', 'original'); j.put('take.mp3', 'approved take'); j.put('plan.md', 'the plan');
      const w = await j.write('notes.md', 'by the agent');
      A.eq([j.get('notes.md'), j.kept(), j.points().length], ['by the agent', ['original'], 0], 'fails: no restore point, so the original is kept (' + w.content.split('\n').pop() + ')');
      await j.speak('take.mp3'); A.eq([j.get('take.mp3'), j.get('take-2.mp3')], ['approved take', 'new take'], 'fails: a clip goes beside the approved one');
      const c = await j.sh('echo hello');
      A.ok(/^\[no restore point: /.test(c.content) && /hello/.test(c.content), 'fails: a command runs and its first line says that nothing can bring back what it changes');
      fs.renameSync(path.join(j.home, 'kept-originals'), path.join(j.home, 'moved')); j.put('kept-originals', 'in the way');
      const no = await fails(j.write('plan.md', 'lost'));
      A.ok(/nothing was changed/.test(no) && j.get('plan.md') === 'the plan', 'fails: with no copy possible either, nothing is changed (' + no + ')');
      fs.rmSync(path.join(j.home, 'kept-originals')); broken = false; j.skip(3600000);
      await j.write('plan.md', 'a new plan');
      A.eq([j.points().length, j.kept()], [1, []], 'fails: the next try works, and the net is back without a restart');
      const back = await j.store.restoreDetailed('hero', j.points()[0].id); A.eq([back.ok, j.get('plan.md')], [true, 'the plan'], 'fails: and it restores');
    })(),
    (async () => {   // switched off by its owner: as in 0.16.0
      const j = job(runGit, { off: true }); j.put('notes.md', 'original');
      const w = await j.write('notes.md', 'by the agent');
      A.eq([j.get('notes.md'), j.kept(), j.points().length, /no restore point/.test(w.content)], ['by the agent', [], 0, false], 'switched off: file tools work as before, with no copies');
    })()
  ]);
  fs.rmSync(BASE, { recursive: true, force: true });
  A.report('save-first-restore.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
