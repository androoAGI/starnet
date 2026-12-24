/* sidecar/save-first.js — NOTHING IS REPLACED BEFORE ITS OLD VERSION IS SAFE, and a finished picture is never lost.

   Three rules live here (customer report 2026-12-22, release review 2026-12-23).

   1. PROVE WHERE IT GOES BEFORE PAYING FOR IT. image_generate and voice_generate used to ask for the save path after the provider had
      answered. That step also takes the folder's restore point, and on a slow folder the tool timed out behind it and the
      finished picture was thrown away. So a tool that pays for bytes and then writes them does it in this order:
        const save = await begin(aid, rel, ctx)     the folder is proven (a card may ask here, once); what can be seen to go wrong costs nothing
        await save.startRestorePoint()              the files there now are noted, THEN the restore point runs while the provider works
        ... the paid call ...
        const placed = await save.target(name)      the folder is re-proven to be the same one; no second card
        await save.publish(placed.abs, bytes, …)    beside the target first, then one rename: a stop leaves the old file as it was
      A new file waits for nothing. A file already there is replaced only when a restore point holds the version that was there when
      the call began. In every other case (still running, failed, left out of it, changed or made meanwhile, not readable, a
      folder, open in another program) the bytes go beside it under a free name.

   2. ONE RESTORE POINT AT A TIME (oneAtATime). The tools above return while their own restore point still runs, so the next write waits for it,
      for a limited time. What it is told then is the truth: a restore point was saved, or `missed`. "Saved" is not "holds this file":
      point.holds(abs, bytes) asks the restore point itself (a .gitignore, an upload, a cloned repository inside: checkpoint-store.js holds).

   3. MISSED IS NOT "GO AHEAD". A file tool saves a copy of the bytes it is about to destroy first (keepOriginal), or changes nothing. What a
      command will touch cannot be known: it is not started while a restore point still runs, and when none could be made, or a big
      folder's last one is reused, it runs and says so (beforeCommand). Node only. */
'use strict';
const { note: failNote } = require('./failopen.js');
const { writeAtomicAsync } = require('./persist/write-async.js');
const { makeKeyedMutex } = require('./durable-store.js');
const { existsSync, statSync, renameSync, promises: disk } = require('node:fs');
const { createHash } = require('node:crypto');

const OFF_CLOCK_MAX_MS = 120000;   // the same ceiling run-paths.js gives a restore point
const WAIT_MS = 60000;             // a file tool's wait for an earlier restore point: half of that, because its own comes after it
const COMMAND_WAIT_MS = 110000;    // a command cannot save a copy instead, so it waits as long as its clock can be held
const DEAD_MS = 300000;            // past this a restore point counts as failed: every step of a real one has a limit of its own
const QUICK_MS = 1000;             // a restore point this quick is made before every command
const VERSIONS_MS = 5000;          // a folder that does not answer: nothing is known about it, so nothing in it is replaced
const KEPT_DIR = 'kept-originals';
const KEPT_NEWEST = 5;             // of one file, beside the first copy ever made of it

// run `work` with the tool's own timeout paused, never for longer than the ceiling
async function offTheClock(ctx, work) {
  const release = ctx && typeof ctx.holdTimeout === 'function' ? ctx.holdTimeout() : null;
  const timer = typeof release === 'function' ? setTimeout(release, OFF_CLOCK_MAX_MS) : null;
  try { return await work(); }
  finally { if (timer) clearTimeout(timer); if (typeof release === 'function') release(); }
}

// `work` (it never rejects), or the end of the limit, whichever comes first
function atMost(work, ms, tag, what) {
  let timer = null;
  const limit = new Promise(resolve => { timer = setTimeout(() => { failNote(tag, new Error(what + ' after ' + ms + ' ms')); resolve(); }, ms); });
  return Promise.race([work, limit]).then(() => clearTimeout(timer));
}

/* The host's restore-point maker, one call after the other. `take` answers with the restore point, with null where there is no net (it is
   switched off, or this folder has none), or with { missed }. A caller waits for the ones before it that have BEGUN, and its limit
   counts from when each began, so a stuck one costs one wait, not one for every write after it. One that still runs then
   answers { missed: 'running' }: asking the store as well would only queue behind it.
   opts.patient (the pictures above: they have a limit of their own, and go beside) waits for them all.
   opts.fresh   (the file does not exist yet) waits for none: there is nothing to lose.
   opts.command waits as long as a tool's clock can be held. */
function oneAtATime(take, { now, wait = WAIT_MS, command = COMMAND_WAIT_MS, dead = DEAD_MS }) {
  const open = new Set();   // asked for and not finished, oldest first
  return (...args) => {
    const opts = args[2] || {}, before = [...open], me = { began: null, done: null }, asked = now();
    const mine = (async () => {
      for (const one of before) {
        if (opts.patient) { await one.done; continue; }
        if (one.began == null || opts.fresh) continue;
        const age = now() - one.began;
        const left = opts.command ? Math.min(command - (now() - asked), dead - age) : wait - age;
        if (left > 0) await atMost(one.done, left, 'savefirst.wait', 'a restore point still runs');
      }
      const still = opts.patient ? null : before.find(one => open.has(one) && one.began != null);
      if (still) return { missed: now() - still.began < dead ? 'running' : 'failed' };
      me.began = now();
      return take(...args);
    })();
    me.done = mine.then(() => {}, () => {}).then(() => { open.delete(me); });   // the caller sees its own failure; the next one starts either way
    open.add(me);
    return mine;
  };
}

/* The host's memory of what a job's restore points did, per turn and folder. `due` says whether to ask the store again: always for a file tool
   (it is about to change something) and in a folder that answers quickly, and otherwise not before ten times what the last try took, so a
   big folder is not read again for every `ls` (the command says so: reused), and a failed try is repeated without stalling the job. */
function makeTries({ now, least = 30000 }) {
  const tries = new Map();
  return {
    due(key, isFileTool) {
      const t = tries.get(key);
      return !t || (t.ok && (isFileTool || t.took < QUICK_MS)) || now() >= t.again;
    },
    ok: key => { const t = tries.get(key); return !!(t && t.ok); },
    // what a command is told when nothing is asked: the last try failed, or how old the restore point is that it leans on
    reused(key) { const t = tries.get(key); return t && t.ok ? { missed: 'reused', ageMs: now() - t.at } : { missed: 'failed' }; },
    begin(key) { const at = now(); tries.set(key, { ok: false, again: Infinity }); return ok => { const took = now() - at; tries.set(key, { ok, at, took, again: now() + Math.max(ok ? 0 : least, 10 * took) }); }; }
  };
}

// The words and the wait every command tool shares. `nothing` ends the sentence for a call that does not start ("nothing was run").
// Returns the line that goes on top of the result ('' when a restore point holds the folder, or this folder has no net).
async function beforeCommand(ctx, root, label, nothing) {
  if (!ctx || typeof ctx.checkpointMutation !== 'function') return '';
  let point = null;
  try { point = await offTheClock(ctx, () => ctx.checkpointMutation(root, label, { always: true, command: true })); }
  catch (e) { failNote('savefirst.command', e); point = { missed: 'failed' }; }
  // the call was stopped or ran out of time while it waited: the agent was told so, so nothing is done late
  if (ctx.signal && ctx.signal.aborted) throw Object.assign(new Error('this was stopped while its restore point was being made, so ' + nothing), { toolSummary: 'cancelled' });
  if (!point || !point.missed) return '';
  if (point.missed === 'reused') return '[restore point: the newest one of this folder is ' + Math.max(1, Math.ceil(point.ageMs / 1000)) + ' s old, so what changed since then cannot be brought back from RESTORE]\n';
  if (point.missed === 'running') throw new Error('StarNet is still saving a restore point of this folder, so what this could change is not protected yet and ' + nothing + '. Try again in a minute.');
  return '[no restore point: StarNet could not save one for this folder before this ran, so what it changed or deleted cannot be brought back from RESTORE]\n';
}

let sequence = 0;
// a name the disk takes: 255 characters on Windows, 255 bytes elsewhere. `tail` (a hash, a number, the ending) always stays whole
function fitName(stem, tail) {
  const chars = Array.from(stem);
  while (chars.length > 1 && Buffer.byteLength(chars.join('') + tail) > 200) chars.pop();
  return chars.join('') + tail;
}
/* Save the bytes a file tool is about to destroy, in the agent's own workspace, and prove the copy. Throws when it cannot.
   A job that replaces the same file every day must not fill the disk: of each file the FIRST copy stays (it can be the person's own version)
   and the newest KEPT_NEWEST of the later ones. The names say which is which: <name>-first-<file>-<content>.<ext>, then <name>-<file>-<content>.<ext>.
   A copy somebody changed is theirs: it is never written over, so the same version then goes to the next name (<name>-2-<file>-<content>.<ext>). */
const MARKS = ['', '2-', '3-', '4-', '5-', '6-', '7-', '8-', '9-'];
const keeping = makeKeyedMutex();   // one at a time per folder: what one call was just told is safe is never what another is dropping
const digest = (value, n) => createHash('sha256').update(value).digest('hex').slice(0, n);
async function keepOriginal(o) { return keeping.run(o.jail, () => keepOne(o)); }
async function keepOne({ fsp, pathMod: P, jail, abs, bytes }) {
  const ext = P.extname(abs), dir = P.join(jail, KEPT_DIR);
  await fsp.mkdir(dir, { recursive: true });
  const inside = P.relative(await fsp.realpath(jail), await fsp.realpath(dir));
  if (inside !== KEPT_DIR) throw new Error('the folder for kept copies leads somewhere else');
  // named by its content: the same version is kept once
  const which = digest(process.platform === 'linux' ? abs : keyOf(abs), 8), hash = digest(bytes, 12), all = await fsp.readdir(dir);
  const named = (mark, h) => fitName(P.basename(abs, ext), '-' + mark + which + '-' + h + ext);
  const hashIn = name => name.slice(name.length - ext.length - 12, name.length - ext.length);
  const copies = marks => all.filter(name => /^[0-9a-f]{12}$/.test(hashIn(name)) && marks.some(mark => name === named(mark, hashIn(name))));
  const look = async f => { try { return (await fsp.readFile(f)).equals(bytes) ? 'same' : 'other'; } catch (e) { if (e && e.code === 'ENOENT') return ''; throw e; } };
  const first = named('first-', hash), firsts = copies(['first-']), later = copies(MARKS);
  if (firsts.includes(first) && await look(P.join(dir, first)) === 'same') return KEPT_DIR + '/' + first;
  let name = '', file = '', there = 'other', newest = true;
  for (const mark of firsts.length || later.length ? MARKS : ['first-', ...MARKS]) { name = named(mark, hash); file = P.join(dir, name); there = await look(file); if (there !== 'other') break; }
  if (there === 'other') throw new Error('every name for this copy is taken by one that was changed since');
  try { await writeAtomicAsync({ fsp, path: P }, file, bytes); }   // on the disk before the old version goes; one kept earlier becomes the newest
  catch (e) { if (!there) throw e; newest = false; failNote('savefirst.kept.again', e); }
  if (await look(file) !== 'same') throw new Error('the saved copy does not match the file');
  await dropBetween({ fsp, P, dir, hashIn, mine: newest ? file : '', others: later.filter(n => n !== name), keep: KEPT_NEWEST - 1 });
  return KEPT_DIR + '/' + name;
}
/* The later copies past the newest `keep`. Only what is still exactly what was written here goes: a copy somebody changed is theirs.
   `mine` was written just now, so it is the newest whatever the clock says. The dates of copies made while the clock ran ahead are put right,
   in their order, or every new copy would go in place of them until that day comes. */
async function dropBetween({ fsp, P, dir, hashIn, mine, others, keep }) {
  const rows = [], when = mine ? (await fsp.lstat(mine)).mtimeMs : Infinity;
  for (const name of others) {
    try {
      const file = P.join(dir, name), st = await fsp.lstat(file);
      if (others.length <= keep && st.mtimeMs < when) continue;   // nothing to do for it: it is not read
      if (st.isFile() && digest(await fsp.readFile(file), 12) === hashIn(name)) rows.push({ file, at: st.mtimeMs });
    } catch (e) { failNote('savefirst.kept.read', e); }
  }
  rows.sort((a, b) => b.at - a.at);
  try {
    let before = when;
    for (const row of rows) { if (row.at >= before) { row.at = Math.floor(before) - 1; await fsp.utimes(row.file, row.at / 1000, row.at / 1000); } before = row.at; }
  } catch (e) { failNote('savefirst.kept.date', e); }
  for (const row of rows.slice(keep)) { try { await fsp.unlink(row.file); } catch (e) { failNote('savefirst.kept.drop', e); } }
}

// the version of a file: enough to see that it was replaced or edited. '' = not there, '?' = nothing is known, or it is no file
const versionOf = st => (st.isFile() ? st.mtimeMs + ':' + st.size + ':' + st.ino : '?');
function stampOf(abs) {
  try { const st = statSync(abs, { throwIfNoEntry: false }); return st ? versionOf(st) : ''; }
  catch (e) { failNote('savefirst.version', e); return '?'; }
}
const keyOf = name => name.normalize('NFC').toLowerCase();   // macOS may list an accent as two characters

function makeSaveFirst(deps) {
  const fsp = deps.fsp, P = deps.pathMod, resolveInside = deps.resolveInside;

  // the real path a folder has, or will have once its missing tail is created
  async function realTarget(dir) {
    const rest = [];
    for (let cur = dir; ;) {
      try {
        const real = await fsp.realpath(cur);
        if (!(await fsp.stat(real)).isDirectory()) throw new Error(cur + ' is a file, not a folder, so nothing can be saved inside it. Nothing was made: choose another path.');
        return P.join(real, ...rest);
      } catch (e) {
        const up = P.dirname(cur);
        if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') || up === cur) throw e;
        rest.unshift(P.basename(cur)); cur = up;
      }
    }
  }

  // opts.exact: `rel` is the name the file will have (without it the ending is only known once the bytes are here)
  async function begin(aid, rel, ctx, opts) {
    const signal = ctx && ctx.signal;
    // the path proof alone: its restore point is started below, beside the paid call
    const proofCtx = ctx ? Object.assign({}, ctx, { checkpointMutation: undefined }) : ctx;
    const proven = await offTheClock(ctx, () => resolveInside(aid, rel, { scope: 'write', ctx: proofCtx }));
    const dir = P.dirname(proven.abs);
    const realDir = await realTarget(dir);
    if (process.platform === 'win32' && /[<>:"|?*]/.test(P.basename(proven.abs))) throw new Error('a file name on Windows cannot hold < > : " | ? or *, so ' + P.basename(proven.abs) + ' cannot be saved. Nothing was made: choose another name.');
    if (opts && opts.exact && stampOf(proven.abs) === '?') throw new Error('something that is not a file is already called ' + P.basename(proven.abs) + ' in ' + dir + '. Nothing was made: choose another name.');
    const stem = keyOf(P.basename(proven.abs, P.extname(proven.abs)));
    // point: 'none' (no net here) | 'running' | 'saved' | 'missed'
    let started = false, point = 'none', holds = null, settled = Promise.resolve(), before = null;

    // the files the bytes could land on, as they are before the provider is asked (the exact name can come later)
    async function noteVersions() {
      const seen = new Map();
      try {
        const names = (await disk.readdir(dir)).filter(name => keyOf(name).startsWith(stem));
        await Promise.all(names.map(async name => { try { seen.set(keyOf(name), versionOf(await disk.stat(P.join(dir, name)))); } catch (e) { if (!e || e.code !== 'ENOENT') failNote('savefirst.versions', e); } }));
      } catch (e) { if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR')) { failNote('savefirst.versions', e); return; } }
      before = seen;
    }

    // resolves once the versions are noted; the restore point itself runs on, beside the paid call
    async function startRestorePoint() {
      if (started) return;
      started = true;
      let late = false;
      const noted = noteVersions().then(() => { if (late) before = null; });   // an answer after its limit says nothing about the start
      await atMost(noted, VERSIONS_MS, 'savefirst.versions', 'the folder was not read');
      late = true;
      if (!ctx || typeof ctx.checkpointMutation !== 'function') return;
      point = 'running';
      settled = Promise.resolve().then(() => ctx.checkpointMutation(proven.base, 'fs mutation', { resolvedRoot: true, patient: true }))
        .then(r => { holds = (r && r.holds) || null; point = !r ? 'none' : r.missed ? 'missed' : 'saved'; }, e => { failNote('savefirst.checkpoint', e); point = 'missed'; });
    }
    function waitForRestorePoint() {
      return new Promise(resolve => {
        const end = () => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', end); resolve(); };
        const timer = setTimeout(end, OFF_CLOCK_MAX_MS);
        if (signal) { if (signal.aborted) return end(); signal.addEventListener('abort', end, { once: true }); }
        settled.then(end);
      });
    }
    async function target(name) {
      await fsp.mkdir(dir, { recursive: true });
      // the proof is as old as the paid call was long: a link swapped in meanwhile must not carry the bytes elsewhere
      if (await fsp.realpath(dir) !== realDir) throw new Error('the folder ' + dir + ' changed while this was being made, so nothing was saved there.');
      const abs = P.join(dir, P.basename(name));
      if (point === 'running' && existsSync(abs)) await offTheClock(ctx, waitForRestorePoint);
      return Object.assign({}, proven, { abs });
    }
    function beside(abs) {
      const ext = P.extname(abs), stem = P.basename(abs, ext), free = n => P.join(P.dirname(abs), Buffer.byteLength(stem + ext) > 240 ? fitName(stem, '-' + n + ext) : stem + '-' + n + ext);
      let n = 2; while (existsSync(free(n))) n++;
      return free(n);
    }
    // the one version that may be replaced: '' = nothing is there, null = none (what stands there has to stay)
    async function replaceable(abs) {
      const now = stampOf(abs);
      if (!now) return '';
      if ((point !== 'saved' && point !== 'none') || now === '?' || !before || before.get(keyOf(P.basename(abs))) !== now) return null;
      if (!holds) return now;   // no net here: replaced, as ever
      try { return await holds(abs, await fsp.readFile(abs)) && stampOf(abs) === now ? now : null; }
      catch (e) { failNote('savefirst.holds', e); return null; }
    }
    /* check() throws when the call was stopped. From the last check to published() is one turn of the event loop, so a stop cannot
       land between them: either the old file is untouched and nothing is announced, or the new one stands and is. */
    async function publish(abs, bytes, { check, published }) {
      const staging = P.join(P.dirname(abs), '.pending-' + process.pid + '-' + (++sequence));   // short: the target's own name may be as long as the disk takes
      try {
        const old = await replaceable(abs);
        await fsp.writeFile(staging, bytes, { flag: 'wx' });
        check();
        let spot = stampOf(abs) === old ? abs : beside(abs);
        const place = () => renameSync(staging, spot);
        try { place(); }
        catch (e) {
          if (!existsSync(spot)) throw e;
          spot = beside(abs);   // the name is taken in a way only the rename could show: open in another program, or write-protected
          place();
        }
        published(spot);
      } finally {
        await fsp.unlink(staging).catch(e => { if (!e || e.code !== 'ENOENT') failNote('savefirst.staging', e); });
      }
    }
    return { base: proven.base, startRestorePoint, target, publish };
  }
  return { begin };
}

module.exports = { makeSaveFirst, oneAtATime, makeTries, beforeCommand, keepOriginal, OFF_CLOCK_MAX_MS };
