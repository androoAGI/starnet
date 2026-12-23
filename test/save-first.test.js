/* node test/save-first.test.js — a finished picture is never lost to a slow restore point (customer report 2026-12-22:
   three ChatGPT-plan images in a row "timed out after 125000ms", 245 s on the wall, no PNG).
   Drives the real registry + image_generate / voice_generate on a fake clock; disk work is real. */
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

// o: { renders:[{ms,text?}], snapshotMs, tool, args, before(home), deps(home), ctx, during(home) }
async function play(o) {
  const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-save-first-'));
  const home = path.join(ROOT, 'hero'); fs.mkdirSync(home, { recursive: true });
  if (o.before) o.before(home, ROOT);
  let now = 0, id = 0, posts = 0, snapshots = 0, snapshotAt = null; const timers = new Map(), emitted = [];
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
      if (o.during) o.during(home, ROOT);
      return { status: 200, text: async () => sse(r.text ? { type: 'message', content: [{ type: 'output_text', text: r.text }] } : { type: 'image_generation_call', status: 'completed', result: PNG_B64 }) };
    };
    const deps = Object.assign({ fsp, pathMod: path, root: ROOT }, o.deps ? o.deps(home, ROOT) : {});
    const tool = o.tool === 'voice'
      ? makeVoiceTools(Object.assign({ synth: async () => { posts++; await wait(5000); return { ok: true, buf: Buffer.from('mp3'), ext: 'mp3' }; } }, deps)).generateTool
      : makeImageTools(Object.assign({ openrouter: { provider: 'codex', protocol: 'codex-responses', getToken: async () => 'tok' }, fetchImpl, codexHostModels: async () => ['gpt-5.6-luna', 'gpt-5.5'] }, deps)).generateTool;
    const clock = { now: () => now };
    const reg = makeRegistry({ clock }); reg.register(tool);
    let done = null;
    reg.dispatch({ id: 'c1', name: tool.name, args: o.args || { prompt: 'a fox', path: 'fox.png' } }, Object.assign({
      agentId: 'hero', emit: (n, p) => emitted.push([n, p]), consent: async () => ({ allow: true }), clock,
      checkpointMutation: async () => { snapshots++; snapshotAt = now; await wait(o.snapshotMs || 0); return null; }
    }, o.ctx || {})).then(r => { done = r; });
    const settle = async () => { for (let i = 0; i < 4; i++) { await new Promise(r => realSet(r, 12)); await new Promise(r => setImmediate(r)); } };
    await settle();
    // the clock stands still until the restore point was asked for: reading the folder first is real disk work
    for (let i = 0; i < 25 && !snapshots && !done && !(o.ctx && 'checkpointMutation' in o.ctx); i++) await settle();
    while (!done && timers.size) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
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

  const failing = await play({ ctx: { checkpointMutation: async () => { throw new Error('store unavailable'); } } });
  A.eq([failing.r.ok, failing.files], [true, ['fox.png']], 'a restore point that fails is fail-open, as before');

  const voice = await play({ tool: 'voice', snapshotMs: 300000, args: { text: 'hello', path: 'take' } });
  A.eq([voice.r.ok, voice.files, voice.seconds], [true, ['take.mp3'], 5], 'voice_generate: the same order, the clip is not lost either (' + say(voice) + ')');
  // the restore point holds the file as it was when the render began: a version made since is not in it, so it is never replaced
  const fresh = { during: home => fs.writeFileSync(path.join(home, 'fox.png'), 'edited while it rendered') };
  const edited = await play(Object.assign({ snapshotMs: 1000 }, over, fresh));
  A.eq([edited.r.ok, edited.files, String(edited.bytes['fox.png'])], [true, ['fox-2.png', 'fox.png'], 'edited while it rendered'], 'a file edited during the render is kept, the picture goes beside it');
  A.ok(/no restore point holds this version/.test(edited.r.content), 'and the reply says why (' + say(edited) + ')');
  const made = await play(Object.assign({ snapshotMs: 1000 }, fresh));
  A.eq([made.files, String(made.bytes['fox.png'])], [['fox-2.png', 'fox.png'], 'edited while it rendered'], 'so is a file that was made during the render');

  // THE NEXT WRITE. The host gives one restore point per turn and folder. The picture tool returns while its own still runs, and the
  // write after it was told "already taken" and changed a file that was not in it yet (12-23). The real tools, on a host that counts the same way.
  {
    const { oneAtATime } = require('../sidecar/save-first.js');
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
    // the wait ends: a restore point that never finishes must not stop the agent from working
    const log = [], slow = oneAtATime(async (n, _l, o) => { log.push(n); if (n === 'stuck') await new Promise(() => {}); return n; }, { now: Date.now, file: 900, other: 200 });
    slow('stuck'); const at = Date.now();
    A.eq(await slow('terminal', '', { always: true }), 'terminal', 'a terminal goes on after its own limit');
    A.ok(log.length === 2 && Date.now() - at >= 190, 'not before');
    A.eq(await slow('write', '', { resolvedRoot: true }), 'write', 'and so does a file write');
    const again = Date.now(); await slow('next', '', { resolvedRoot: true }); await slow('next', '', { always: true });
    A.ok(Date.now() - again < 500, 'the stuck one had its time: the writes after that do not wait for it again (' + (Date.now() - again) + ' ms)');
    let told = false; slow('picture', '', { resolvedRoot: true, patient: true }).then(() => { told = true; });
    await pause(100); const third = Date.now(); await slow('next', '', { resolvedRoot: true });
    A.ok(Date.now() - third < 500, 'nor for a picture that queues behind it (' + (Date.now() - third) + ' ms)');
    A.eq(told, false, 'a picture is not told "done" for one that is not: it goes beside instead');
    A.ok(/checkpointMutation: require\('\.\/save-first\.js'\)\.oneAtATime\(async \(rootCandidate[\s\S]{200,3500}?\n    \}, \{ now: \(\) => performance\.now\(\) \}\),/.test(require('./helpers/source.js').readSidecarIndex()), 'the station hands every tool that one');
  }
  A.report('save-first.test');
})().catch(e => { console.error(e && e.stack || e); process.exit(1); });
