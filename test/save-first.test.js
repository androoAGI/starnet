/* node test/save-first.test.js — a finished picture is never lost to a slow restore point (customer report 2026-12-22:
   three ChatGPT-plan images in a row "timed out after 125000ms", 245 s on the wall, no PNG).
   Drives the real registry + image_generate / voice_generate on a fake clock; disk work is real.
   Since the release review of 2026-12-23 also: a stop at any moment leaves the old file as it was and announces nothing; a file changed at
   any moment of the call is kept; and no tool destroys bytes that no restore point holds without saving a copy of them first.
   The same with real Git, the station's own callback and a real restore: test/save-first-restore.test.js. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const { makeImageTools } = require('../sidecar/tools/builtin/image.js');
const { makeVoiceTools } = require('../sidecar/tools/builtin/voice.js');
const { makeRegistry } = require('../sidecar/tools/registry.js');
const { logoPng } = require('./helpers/png-fixture.js');
const PNG = logoPng(), PNG_B64 = PNG.toString('base64');
const realSet = global.setTimeout, realClear = global.clearTimeout;
const sse = item => 'data: ' + JSON.stringify({ type: 'response.output_item.done', item }) + '\n\ndata: ' + JSON.stringify({ type: 'response.completed', response: { output: [item] } }) + '\n\n';

// o: { renders:[{ms,text?}], snapshotMs, tool, args, before(home), deps(home, ROOT, stop), ctx, during(home, ROOT, stop), stopAt (ms) }
async function play(o) {
  const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-save-first-'));
  const home = path.join(ROOT, 'hero'); fs.mkdirSync(home, { recursive: true });
  if (o.before) o.before(home, ROOT);
  let now = 0, id = 0, posts = 0, snapshots = 0, snapshotAt = null; const timers = new Map(), emitted = [];
  const ac = new AbortController(), stop = () => ac.abort();
  const wait = (ms, signal) => new Promise((res, rej) => {
    const t = global.setTimeout(res, ms);
    if (signal) signal.addEventListener('abort', () => { global.clearTimeout(t); rej(new DOMException('This operation was aborted', 'AbortError')); }, { once: true });
  });
  global.setTimeout = (fn, ms) => { timers.set(++id, { fn, at: now + (ms || 0) }); return { id, unref() {}, ref() {} }; };
  global.clearTimeout = t => { if (t) timers.delete(t.id); };
  try {
    const renders = o.renders || [{ ms: 40000 }];
    const fetchImpl = async (url, init) => {
      const r = renders[Math.min(posts++, renders.length - 1)];
      await wait(r.ms, init.signal);
      if (o.during) o.during(home, ROOT, stop);
      return { status: 200, text: async () => sse(r.text ? { type: 'message', content: [{ type: 'output_text', text: r.text }] } : { type: 'image_generation_call', status: 'completed', result: PNG_B64 }) };
    };
    const deps = Object.assign({ fsp, pathMod: path, root: ROOT }, o.deps ? o.deps(home, ROOT, stop) : {});
    const tool = o.tool === 'voice'
      ? makeVoiceTools(Object.assign({ synth: async () => { posts++; await wait(5000); if (o.during) o.during(home, ROOT, stop); return { ok: true, buf: Buffer.from('mp3'), ext: 'mp3' }; } }, deps)).generateTool
      : (o.makeImage || makeImageTools)(Object.assign({ openrouter: { provider: 'codex', protocol: 'codex-responses', getToken: async () => 'tok' }, fetchImpl, codexHostModels: async () => ['gpt-5.6-luna', 'gpt-5.5'] }, deps)).generateTool;
    const clock = { now: () => now };
    const reg = makeRegistry({ clock }); reg.register(tool);
    let done = null;
    if (o.stopAt != null) global.setTimeout(stop, o.stopAt);
    reg.dispatch({ id: 'c1', name: tool.name, args: o.args || { prompt: 'a fox', path: 'fox.png' } }, Object.assign({
      agentId: 'hero', signal: ac.signal, emit: (n, p) => emitted.push([n, p]), consent: async () => ({ allow: true }), clock,
      checkpointMutation: async () => { snapshots++; snapshotAt = now; if (o.atSnapshot) o.atSnapshot(home); await wait(o.snapshotMs || 0); return { created: true }; }
    }, o.ctx || {})).then(r => { done = r; });
    const settle = async () => { for (let i = 0; i < 4; i++) { await new Promise(r => realSet(r, 12)); await new Promise(r => setImmediate(r)); } };
    await settle();
    // the clock stands still until the restore point was asked for (or the provider was): reading the folder first is real disk work
    for (let i = 0; i < 25 && !snapshots && !posts && !done && !ac.signal.aborted; i++) await settle();
    // a stopped call is answered at once while its tool still runs: play on, so that anything it does late is seen
    const more = () => !done || (ac.signal.aborted && now < 400000);
    while (more() && timers.size) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      // a long jump is a limit running out, not work: real disk work gets its time first
      if (next[1].at - now > 30000 && !done && posts) for (let i = 0; i < 6 && !done && timers.has(next[0]); i++) await settle();
      if (!timers.has(next[0])) continue;
      timers.delete(next[0]); now = Math.max(now, next[1].at); next[1].fn(); await settle();
    }
    const files = fs.readdirSync(home, { recursive: true }).map(f => String(f).split(path.sep).join('/')).filter(f => fs.statSync(path.join(home, f)).isFile()).sort();
    const bytes = Object.fromEntries(files.map(f => [f, fs.readFileSync(path.join(home, f))]));
    return { r: done || { content: 'STUCK' }, seconds: now / 1000, posts, snapshots, snapshotAt, files, bytes, emitted };
  } finally {
    global.setTimeout = realSet; global.clearTimeout = realClear;
    fs.rmSync(ROOT, { recursive: true, force: true });
  }
}
const pause0 = ms => new Promise(r => realSet(r, ms));
const say = x => String(x.r.content).slice(0, 140);

(async () => {
  // one fake clock is patched in at a time, so the cases run one after another
  const stuck = await play({ snapshotMs: 300000 });
  A.eq([stuck.r.ok, stuck.files, stuck.posts], [true, ['fox.png'], 1], 'a restore point stuck for 5 minutes no longer loses the finished picture (' + say(stuck) + ')');
  A.eq(stuck.seconds, 40, 'and the picture does not wait for it: done when the render is');
  A.ok(stuck.bytes['fox.png'].equals(PNG), 'the saved bytes are the rendered ones');

  const usual = await play({ snapshotMs: 2000, renders: [{ ms: 100000 }] });
  A.eq([usual.r.ok, usual.seconds, usual.snapshots, usual.snapshotAt], [true, 100, 1, 0], 'one restore point, taken as the render starts, adds no time');

  const over = { before: home => fs.writeFileSync(path.join(home, 'fox.png'), 'approved') };
  const held = await play(Object.assign({ snapshotMs: 60000 }, over));
  A.eq([held.r.ok, held.files, held.seconds], [true, ['fox.png'], 60], 'replacing a file waits for its restore point');
  A.ok(held.bytes['fox.png'].equals(PNG), 'then replaces it');
  const beside = await play(Object.assign({ snapshotMs: 600000 }, over));
  A.eq([beside.r.ok, beside.files], [true, ['fox-2.png', 'fox.png']], 'a restore point that never finishes: the picture goes beside the file (' + say(beside) + ')');
  A.eq(String(beside.bytes['fox.png']), 'approved', 'the unprotected file is left alone');
  A.eq(beside.r.summary, 'image → fox-2.png', 'the summary (artifacts.js reads the path from it) names the file that was written');
  A.ok(/Saved beside fox\.png/.test(beside.r.content) && beside.emitted.some(e => e[0] === 'deliverable' && e[1].title === 'fox-2.png'), 'the reply and the deliverable name it too');

  const slow = await play({ renders: [{ ms: 200000 }] });
  A.eq([slow.r.ok, slow.files], [true, ['fox.png']], 'a 200 s ChatGPT render is waited for');
  const never = await play({ renders: [{ ms: 900000 }] });
  A.ok(!never.r.ok && never.seconds === 240 && /did not return the image within 240 seconds/.test(never.r.content) && !/UNKNOWN|Verify/.test(never.r.content), 'a render past the limit says so plainly, with no "verify first" (' + say(never) + ')');
  const second = await play({ renders: [{ ms: 90000, text: 'no image tool' }, { ms: 90000 }] });
  A.eq([second.r.ok, second.posts], [true, 2], 'a second image host has time to answer');

  let asked = 0;
  const refused = await play({ args: { prompt: 'a fox', path: path.join(os.tmpdir(), 'elsewhere', 'fox.png') }, deps: () => ({ pathTrust: async p => { asked++; throw new Error('access to ' + p + ' was denied'); } }) });
  A.eq([refused.r.ok, refused.posts, refused.snapshots, asked], [false, 0, 0, 1], 'a refused folder is refused before anything is sent to the provider');
  const escape = await play({ args: { prompt: 'a fox', path: '../fox.png' } });
  A.eq([escape.r.ok, escape.posts], [false, 0], 'so is a path out of the workspace');
  let cards = 0;
  const once = await play({ args: { prompt: 'a fox', path: path.join(os.tmpdir(), 'starnet-save-first-once-' + process.pid, 'fox.png') },
    deps: () => ({ pathTrust: async p => { cards++; return { base: path.dirname(p), abs: p }; } }) });
  A.eq([once.r.ok, cards], [true, 1], 'an "allow once" folder is asked about once per picture');
  fs.rmSync(path.join(os.tmpdir(), 'starnet-save-first-once-' + process.pid), { recursive: true, force: true });

  const link = await play({ args: { prompt: 'a fox', path: 'art/fox.png' }, before: (home, root) => { fs.mkdirSync(path.join(home, 'art')); fs.mkdirSync(path.join(root, 'outside')); },
    during: (home, root) => { fs.rmdirSync(path.join(home, 'art')); fs.symlinkSync(path.join(root, 'outside'), path.join(home, 'art'), 'junction'); } });
  A.ok(!link.r.ok && /changed while this was being made/.test(link.r.content), 'a folder swapped for a link during the render does not carry the picture out (' + say(link) + ')');

  // NO RESTORE POINT: a new file is saved, a file that is already there is never replaced
  for (const [how, checkpointMutation] of [['throws', async () => { throw new Error('store unavailable'); }], ['answers "failed"', async () => ({ missed: 'failed' })]]) {
    const failing = await play({ ctx: { checkpointMutation } });
    A.eq([failing.r.ok, failing.files], [true, ['fox.png']], 'a restore point that ' + how + ' costs no new picture');
    const kept = await play(Object.assign({ ctx: { checkpointMutation } }, over));
    A.eq([kept.r.ok, kept.files, String(kept.bytes['fox.png'])], [true, ['fox-2.png', 'fox.png'], 'approved'], 'and when it ' + how + ' the picture goes beside a file that is already there');
  }
  const noNet = await play(Object.assign({ ctx: { checkpointMutation: async () => null } }, over));
  A.eq([noNet.files, noNet.bytes['fox.png'].equals(PNG)], [['fox.png'], true], 'where there is no net (switched off, a remote computer) a file is replaced, as in 0.16.0');

  const voice = await play({ tool: 'voice', snapshotMs: 300000, args: { text: 'hello', path: 'take' } });
  A.eq([voice.r.ok, voice.files, voice.seconds], [true, ['take.mp3'], 5], 'voice_generate: the same order, the clip is not lost either (' + say(voice) + ')');
  // the restore point holds the file as it was when the render began: a version made since is not in it, so it is never replaced
  const fresh = { during: home => fs.writeFileSync(path.join(home, 'fox.png'), 'edited while it rendered') };
  const edited = await play(Object.assign({ snapshotMs: 1000 }, over, fresh));
  A.eq([edited.r.ok, edited.files, String(edited.bytes['fox.png'])], [true, ['fox-2.png', 'fox.png'], 'edited while it rendered'], 'a file edited during the render is kept, the picture goes beside it');
  A.ok(/no restore point holds this version/.test(edited.r.content), 'and the reply says why (' + say(edited) + ')');
  const made = await play(Object.assign({ snapshotMs: 1000 }, fresh));
  A.eq([made.files, String(made.bytes['fox.png'])], [['fox-2.png', 'fox.png'], 'edited while it rendered'], 'so is a file that was made during the render');

  // the first instant: the file is edited as the restore point starts, which then holds the edit or does not. It is kept either way
  const first = await play(Object.assign({ snapshotMs: 1000, atSnapshot: home => fs.writeFileSync(path.join(home, 'fox.png'), 'edited at once') }, over));
  A.eq([first.files, String(first.bytes['fox.png'])], [['fox-2.png', 'fox.png'], 'edited at once'], 'a file edited in the first instant of the call is kept');
  // the last instant: while the finished bytes are being written beside it
  const last = await play(Object.assign({ snapshotMs: 1000, deps: home => ({ fsp: Object.assign({}, fsp, { writeFile: async (f, b, x) => { await fsp.writeFile(f, b, x); fs.writeFileSync(path.join(home, 'fox.png'), 'edited last'); } }) }) }, over));
  A.eq([last.files, String(last.bytes['fox.png'])], [['fox-2.png', 'fox.png'], 'edited last'], 'and so is one edited while the finished picture is being written');
  // a FOLDER with the file's name: found before anything is paid for when the name is whole, stepped around when it is not
  const folder = { before: home => fs.mkdirSync(path.join(home, 'fox.png')) };
  const dir1 = await play(folder);
  A.eq([dir1.r.ok, dir1.posts], [false, 0], 'a folder already called fox.png is refused before the provider is asked');
  A.ok(/not a file is already called fox\.png/.test(dir1.r.content), 'and the reply says so (' + say(dir1) + ')');
  const dir2 = await play(Object.assign({ args: { prompt: 'a fox', path: 'fox' } }, folder));
  A.eq([dir2.r.ok, dir2.files], [true, ['fox-2.png']], 'a name without its ending: the finished picture goes beside that folder (' + say(dir2) + ')');
  // a file another program holds shows it only when it is replaced: the finished picture is still not lost
  const busyFs = Object.assign({}, fsp), realRename = fs.renameSync;
  fs.renameSync = (a, b) => { if (path.basename(String(b)) === 'fox.png') throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); return realRename(a, b); };
  const reload = () => { for (const f of ['save-first.js', 'tools/builtin/image.js']) delete require.cache[require.resolve('../sidecar/' + f)]; };
  let busy; try { reload(); busy = await play(Object.assign({ deps: () => ({ fsp: busyFs }), makeImage: require('../sidecar/tools/builtin/image.js').makeImageTools }, over)); } finally { fs.renameSync = realRename; reload(); }
  A.eq([busy.r.ok, busy.files, String(busy.bytes['fox.png'])], [true, ['fox-2.png', 'fox.png'], 'approved'], 'a file that cannot be replaced: the picture goes beside it (' + say(busy) + ')');

  // A STOP, at every moment. The old file keeps its bytes, nothing new appears, nothing is announced, and it is never called done.
  const moments = {
    'before the provider is asked': { posts: 0, deps: (h, R, stop) => ({ fsp: Object.assign({}, fsp, { realpath: async p => { stop(); return fsp.realpath(p); } }) }) },
    'while the provider works': { posts: 1, stopAt: 3000 },
    'as the provider answers': { posts: 1, during: (h, R, stop) => stop() },
    'while it waits for the restore point': { posts: 1, snapshotMs: 90000, stopAt: 60000 },
    'while the finished bytes are written': { posts: 1, deps: (h, R, stop) => ({ fsp: Object.assign({}, fsp, { writeFile: async (f, b, x) => { await fsp.writeFile(f, b, x); stop(); } }) }) }
  };
  for (const [tool, name, args] of [['voice', 'take.mp3', { text: 'hello', path: 'take.mp3' }], ['image', 'fox.png', { prompt: 'a fox', path: 'fox.png' }]]) {
    for (const [when, m] of Object.entries(moments)) for (const old of [true, false]) {
      const p = await play(Object.assign({ tool, args, before: home => { if (old) fs.writeFileSync(path.join(home, name), 'approved'); } }, m));
      // with nothing to protect there is no wait, so a stop during one finds a finished picture
      if (!old && m.snapshotMs) { A.eq([p.r.ok, p.files], [true, [name]], tool + ', no old file: finished before that stop'); continue; }
      A.eq([!!p.r.ok, p.files, old ? String(p.bytes[name]) : '', p.posts, p.emitted.filter(e => e[0] === 'deliverable').length],
        [false, old ? [name] : [], old ? 'approved' : '', m.posts, 0], tool + ' stopped ' + when + (old ? '' : ', no old file') + ': nothing changed, nothing announced (' + say(p) + ')');
    }
  }
  const spoken = await play({ tool: 'voice', snapshotMs: 1000, args: { text: 'hello', path: 'take.mp3' }, before: home => fs.writeFileSync(path.join(home, 'take.mp3'), 'approved'),
    during: home => fs.writeFileSync(path.join(home, 'take.mp3'), 'another take') });
  A.eq([spoken.files, String(spoken.bytes['take.mp3']), spoken.r.summary.includes('take-2.mp3')], [['take-2.mp3', 'take.mp3'], 'another take', true], 'a clip made meanwhile is kept, and the summary names the new one');
  A.ok(/Saved beside take\.mp3/.test(spoken.r.content), 'the reply says so (' + say(spoken) + ')');

  // THE NEXT WRITE. The host gives one restore point per turn and folder. The picture tool returns while its own still runs, and the
  // write after it was told "already taken" and changed a file that was not in it yet (12-23). The real tools, on a host that counts the same way.
  {
    const { oneAtATime, makeTries } = require('../sidecar/save-first.js');
    const { makeFsTools } = require('../sidecar/tools/builtin/fs.js');
    const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-save-first-next-')), home = path.join(ROOT, 'hero');
    fs.mkdirSync(home); fs.writeFileSync(path.join(home, 'notes.md'), 'old notes'); fs.writeFileSync(path.join(home, 'fox.png'), 'approved');
    const pause = ms => new Promise(r => realSet(r, ms)), points = [], taken = new Set(); let turn = 0, held = null;
    const checkpointMutation = oneAtATime(async root => {
      const key = turn + '|' + root; if (taken.has(key)) return null;
      taken.add(key); if (held) await held;   // slow: what it holds is read at its end
      points.push(Object.fromEntries(fs.readdirSync(home).filter(f => !/pending/.test(f)).map(f => [f, fs.readFileSync(path.join(home, f), 'latin1')])));
      turn++; return { created: true };
    }, { now: Date.now });
    const picture = makeImageTools({ fsp, pathMod: path, root: ROOT, openrouter: { provider: 'codex', protocol: 'codex-responses', getToken: async () => 'tok' }, codexHostModels: async () => ['gpt-5.6-luna'],
      fetchImpl: async () => ({ status: 200, text: async () => sse({ type: 'image_generation_call', status: 'completed', result: PNG_B64 }) }) }).generateTool;
    const clock = { now: () => Date.now() }, reg = makeRegistry({ clock }); reg.register(picture); reg.register(makeFsTools({ fsp, pathMod: path, root: ROOT }).writeTool);
    const run = (name, args) => reg.dispatch({ id: name, name, args }, { agentId: 'hero', emit() {}, consent: async () => ({ allow: true }), clock, checkpointMutation });
    let finish; held = new Promise(r => { finish = r; });
    const first = await run('image_generate', { prompt: 'a new one', path: 'new.png' });
    A.eq([first.ok, points.length], [true, 0], 'the new picture is saved before its restore point is finished');
    const writing = run('fs.write', { path: 'notes.md', content: 'new notes' });
    await pause(60); A.eq(fs.readFileSync(path.join(home, 'notes.md'), 'utf8'), 'old notes', 'the next write waits while that restore point runs');
    finish(); held = null; const wrote = await writing;
    A.eq([wrote.ok, fs.readFileSync(path.join(home, 'notes.md'), 'utf8')], [true, 'new notes'], 'the next write goes through');
    A.ok(points.length >= 1 && points.every(p => p['notes.md'] === 'old notes'), 'after a restore point that holds the old notes');
    await run('image_generate', { prompt: 'another', path: 'other.png' });
    const over2 = await run('image_generate', { prompt: 'the logo', path: 'fox.png' });
    A.ok(over2.ok && fs.readFileSync(path.join(home, 'fox.png')).toString('base64') === PNG_B64 && !fs.existsSync(path.join(home, 'fox-2.png')) && points[points.length - 1]['fox.png'] === 'approved', 'a second picture replaces a file only when a finished restore point holds it (' + String(over2.content).slice(0, 80) + ')');
    await pause(50); fs.rmSync(ROOT, { recursive: true, force: true });
    const say2 = []; const q = oneAtATime(async n => { say2.push(n); if (n === 1) throw new Error('store'); return n; }, { now: Date.now });
    const got = await Promise.allSettled([q(1), q(2)]);
    A.eq([got[0].status, got[1].value, say2], ['rejected', 2, [1, 2]], 'a restore point that fails does not hold up the next');
    // THE WAIT ENDS, and what the caller is told then is the truth: "still running", never "go ahead". The store is not asked behind a stuck one.
    const log = []; let t = 0; const never = async n => { log.push(n); await new Promise(() => {}); };
    const slow = oneAtATime(never, { now: () => t + Date.now() - at0, wait: 300, command: 500, dead: 5000 }), at0 = Date.now(), clocked = async p => { const at = Date.now(); return [await p, Date.now() - at]; };
    slow('stuck'); await pause(1);
    const [w1, ms1] = await clocked(slow('write', '', { resolvedRoot: true }));
    A.ok(w1.missed === 'running' && ms1 >= 200 && ms1 < 480, 'a write waits for its limit and is told that the restore point still runs (' + ms1 + ' ms)');
    const [w2, ms2] = await clocked(slow('write', '', { resolvedRoot: true }));
    A.ok(w2.missed === 'running' && ms2 < 150, 'the stuck one had its time: the writes after that do not wait for it again (' + ms2 + ' ms)');
    const [c1, ms3] = await clocked(slow('command', '', { always: true, command: true }));
    A.ok(c1.missed === 'running' && ms3 >= 400, 'a command cannot save a copy instead, so it waits for its own, longer limit (' + ms3 + ' ms)');
    let told = false; slow('picture', '', { resolvedRoot: true, patient: true }).then(() => { told = true; });
    const [w3, ms4] = await clocked(slow('write', '', { resolvedRoot: true }));
    A.ok(w3.missed === 'running' && ms4 < 150, 'nor for a picture that queues behind it (' + ms4 + ' ms)');
    t = 6000; const [w4] = await clocked(slow('write', '', { resolvedRoot: true }));
    A.eq([w4.missed, told, log], ['failed', false, ['stuck']], 'after five minutes it counts as failed; the picture is still not told "done", and the store was asked once');
    const open = oneAtATime(never, { now: Date.now, wait: 5000 }); open('stuck'); await pause(1);
    const [f1, ms5] = await clocked(open('new', '', { resolvedRoot: true, fresh: true }));
    A.ok(f1.missed === 'running' && ms5 < 150, 'a file that does not exist yet waits for nothing (' + ms5 + ' ms)');
    A.ok(/checkpointMutation: require\('\.\/save-first\.js'\)\.oneAtATime\(async \(rootCandidate[\s\S]{200,3500}?\n    \}, \{ now: \(\) => performance\.now\(\) \}\),/.test(require('./helpers/source.js').readSidecarIndex()), 'the station makes its restore points one after the other');
    // when the store is asked again
    let clockNow = 0; const tries = makeTries({ now: () => clockNow, least: 30000 });
    A.eq([tries.due('k', false), tries.ok('k')], [true, false], 'a folder that was never tried is due');
    const end = tries.begin('k'); A.eq([tries.due('k', true), tries.due('k', false)], [false, false], 'not while one is being made');
    clockNow = 2000; end(true);
    A.eq([tries.due('k', true), tries.due('k', false), tries.ok('k')], [true, false, true], 'a file tool asks again after "nothing changed", a command does not yet');
    clockNow = 22001; A.eq(tries.due('k', false), true, 'and does after ten times what the last one took');
    tries.begin('k')(false); A.eq([tries.due('k', true), tries.ok('k')], [false, false], 'a failed one is not repeated at once, and is not "ok"');
    clockNow += 30000; A.eq(tries.due('k', true), true, 'but after half a minute it is');
  }

  // THE OLD BYTES FIRST: the real file tools on a folder whose restore point is missing
  {
    const { makeFsTools } = require('../sidecar/tools/builtin/fs.js');
    const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-save-first-kept-')), home = path.join(ROOT, 'hero'), keptDir = path.join(home, 'kept-originals');
    fs.mkdirSync(home);
    const at = f => path.join(home, f), read = f => fs.readFileSync(at(f), 'latin1'), kept = () => fs.existsSync(keptDir) ? fs.readdirSync(keptDir).map(f => fs.readFileSync(path.join(keptDir, f), 'latin1')).sort() : [];
    const agent = missed => { const t = makeFsTools({ fsp, pathMod: path, root: ROOT }), ctx = { agentId: 'hero', checkpointMutation: async () => (missed ? { missed } : { created: true }) }; return (n, args) => t[n + 'Tool'].run(args, ctx); };
    const fails = async p => { try { await p; return ''; } catch (e) { return e.message; } };
    for (const missed of ['running', 'failed']) {
      fs.rmSync(keptDir, { recursive: true, force: true });
      const run = agent(missed), old = Buffer.from([0xff, 0xfe, 0, 1, 2, 13, 10, 200]);   // not text: the copy is byte for byte
      fs.writeFileSync(at('raw.bin'), old); fs.writeFileSync(at('notes.md'), 'old notes\n'); fs.writeFileSync(at('gone.md'), 'to delete\n'); fs.writeFileSync(at('log.md'), 'one\n');
      const w = await run('write', { path: 'raw.bin', content: 'new' });
      A.eq([read('raw.bin'), kept()], ['new', [old.toString('latin1')]], missed + ': the old bytes are kept before a file is replaced');
      A.ok(/no restore point holds the earlier version of this file, so StarNet saved a copy of it first: .*kept-originals.raw-first-[0-9a-f]{8}-[0-9a-f]{12}\.bin/.test(w.content), 'and the agent is told where (' + w.content.split('\n').pop() + ')');
      await run('write', { path: 'raw.bin', content: 'newer' }); A.eq(kept().length, 1, 'what this job wrote itself is not copied again');
      const n = await run('write', { path: 'new.md', content: 'x' + missed }); A.eq([kept().length, /kept-originals/.test(n.content)], [missed === 'running' ? 1 : 2, missed !== 'running'], 'a new file needs no copy');
      await run('append', { path: 'log.md', content: 'two\n' }); A.eq([read('log.md'), kept().includes('one\n')], ['one\ntwo\n', false], 'nor does an append, which destroys nothing');
      await run('read', { path: 'notes.md' }); await run('edit', { path: 'notes.md', find: 'old', replace: 'edited' });
      A.ok(read('notes.md') === 'edited notes\n' && kept().includes('old notes\n'), 'an edit keeps the version it changed');
      fs.writeFileSync(at('notes.md'), 'by hand\n'); await run('read', { path: 'notes.md' });
      const p = await run('patch', { patch: '*** Begin Patch\n*** Update File: notes.md\n@@\n-by hand\n+patched\n*** Delete File: gone.md\n*** End Patch' });
      A.ok(!fs.existsSync(at('gone.md')) && read('notes.md') === 'patched\n' && kept().includes('by hand\n') && kept().includes('to delete\n') && /saved copies of them first/.test(p.content), 'a patch keeps every file it changes or deletes, a hand edit in between too');
      // no copy, no change
      const count = kept().length; fs.rmSync(keptDir, { recursive: true }); fs.writeFileSync(keptDir, 'in the way');
      fs.writeFileSync(at('plan.md'), 'the plan\n'); fs.writeFileSync(at('b.md'), 'b\n');
      const no = [await fails(run('write', { path: 'plan.md', content: 'lost' })), await fails(run('patch', { patch: '*** Begin Patch\n*** Update File: b.md\n@@\n-b\n+c\n*** Delete File: plan.md\n*** End Patch' }))];
      A.ok(count >= 4 && no.every(m => /nothing was changed: no restore point holds the present version of (plan|b)\.md, and a copy of it could not be saved either/.test(m)) && read('plan.md') === 'the plan\n' && read('b.md') === 'b\n',
        'when the copy cannot be saved nothing is changed, and the agent is told what to do (' + no[0] + ')');
      A.eq(await fails(run('write', { path: 'fresh-' + missed + '.md', content: 'x' })), '', 'a new file is still saved');
      fs.rmSync(keptDir);
    }
    const run = agent(''); fs.writeFileSync(at('ok.md'), 'held'); await run('write', { path: 'ok.md', content: 'x' });
    A.eq(kept(), [], 'with a restore point nothing is copied');

    // COMMANDS: what they touch cannot be known, so nothing starts while a restore point still runs, and without one the result says so
    const spawns = [], spawn = (...a) => { spawns.push(a); return require('node:child_process').spawn(...a); };
    const { makeShellTool } = require('../sidecar/tools/builtin/shell.js');
    const shell = makeShellTool({ spawn, fs, pathMod: path, root: ROOT }).execTool, verify = require('../sidecar/tools/builtin/verify.js').makeVerifyTool({ spawn, fs, pathMod: path, root: ROOT }).verifyTool;
    const started = [], manager = { start(o) { started.push(o); return { ok: true, persisted: true, session: { sessionId: 't1', name: o.name, state: 'running', cols: 120, rows: 30, pid: 8, cwd: o.cwd, command: o.command } }; },
      storeHealth: () => ({ loaded: 'ok', persisted: true, error: null }) };
    const term = require('../sidecar/tools/builtin/terminal.js').makeTerminalTools({ manager, fs, pathMod: path, root: ROOT, platform: process.platform, envFor: () => ({}),
      environment: { backendId: 'local', ensureWorkspace: () => home, getCwd: () => home } }).tools.find(t => t.name === 'terminal.start');
    const tools = { shell: [shell, { cmd: 'echo hello' }], verify: [verify, { cmd: 'echo hello' }], terminal: [term, { name: 'x', command: 'echo hi' }] };
    for (const [name, [tool, args]] of Object.entries(tools)) {
      const asked = [], go = answer => tool.run(args, { agentId: 'hero', surface: 'interactive', emit() {}, checkpointMutation: async (r2, l, o) => { asked.push(o); return answer; } });
      const n0 = spawns.length + started.length, held = await fails(go({ missed: 'running' }));
      A.ok(/still saving a restore point of this folder.*nothing was (run|started)\. Try again in a minute/.test(held) && spawns.length + started.length === n0, name + ': nothing starts while a restore point still runs (' + held + ')');
      A.eq(asked[0], { always: true, command: true }, name + ' asks as a command');
      const bare = await go({ missed: 'failed' }), full = await go({ created: true }), net = await go(null);
      A.ok(/^\[no restore point: StarNet could not save one for this folder before this ran/.test(bare.content), name + ': without a restore point it runs, and the first line says so');
      A.ok(!/no restore point/.test(full.content + net.content) && bare.content.split('\n').pop() === full.content.split('\n').pop(), 'with one there is no such line, and the end of the result is the same');
      const ac = new AbortController();
      const n1 = spawns.length + started.length, stopped = await fails(tool.run(args, { agentId: 'hero', surface: 'interactive', emit() {}, signal: ac.signal, checkpointMutation: async () => { ac.abort(); return { created: true }; } }));
      A.ok(/this was stopped while its restore point was being made, so nothing was/.test(stopped) && spawns.length + started.length === n1, name + ' stopped meanwhile: nothing starts');
    }
    await pause0(50); fs.rmSync(ROOT, { recursive: true, force: true });
  }
  A.report('save-first.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
