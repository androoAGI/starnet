/* sidecar/save-first.js — PROVE WHERE IT GOES BEFORE PAYING FOR IT (customer report 2026-12-22).

   image_generate and voice_generate asked for the save path only after the provider had answered. That one step also
   takes the folder's restore point, which holds the tool's clock for up to two minutes (run-paths.js). On a folder whose
   restore point was slow, ChatGPT returned the picture, the save step sat behind the restore point, the tool timed out
   (125 s on its own clock, 245 s on the wall) and the finished picture was thrown away.

   So a tool that pays for bytes and then writes them does it in this order:
     const save = await begin(aid, rel, ctx)     the folder is proven (a card may ask here, once); a refused path costs nothing
     save.startRestorePoint()                    the restore point runs WHILE the provider works
     ... the paid call ...
     const placed = await save.target(name)      the folder is re-proven to be the same one; no second card
     const abs = save.free(placed.abs)           same tick as the publish: the name the bytes may take

   A restore point protects what a write destroys, and a new file destroys nothing, so a new file never waits for one.
   A file already there waits (bounded, off the tool's clock); if the restore point is still running after that, the bytes
   go beside it under a free name and the existing file is left alone. So does a file that was made or changed while the
   provider worked: the restore point holds the version before it. A restore point that FAILED is fail-open, as for every
   other write.

   The tool may now return while its restore point still runs. The host hands out one restore point per turn and folder, so
   the next write asked, was told "already taken" and changed files that were not in it yet: oneAtATime makes it wait. Node only. */
'use strict';
const { note: failNote } = require('./failopen.js');
const { existsSync, readdirSync, statSync } = require('node:fs');

const OFF_CLOCK_MAX_MS = 120000;   // the same ceiling run-paths.js gives a restore point

// run `work` with the tool's own timeout paused, never for longer than the ceiling
async function offTheClock(ctx, work) {
  const release = ctx && typeof ctx.holdTimeout === 'function' ? ctx.holdTimeout() : null;
  const timer = typeof release === 'function' ? setTimeout(release, OFF_CLOCK_MAX_MS) : null;
  try { return await work(); }
  finally { if (timer) clearTimeout(timer); if (typeof release === 'function') release(); }
}

// The host's restore-point maker, one call after the other: a caller gets its answer only when the one before is finished.
function oneAtATime(take) {
  let last = Promise.resolve();
  return (...args) => {
    const mine = last.then(() => take(...args));
    last = mine.then(() => {}, () => {});   // the caller sees its own failure; the next one starts either way
    return mine;
  };
}

// the version of a file: enough to see that it was replaced or edited. '' = not there
const stampOf = abs => { const st = statSync(abs, { throwIfNoEntry: false }); return st ? st.mtimeMs + ':' + st.size + ':' + st.ino : ''; };

function makeSaveFirst(deps) {
  const fsp = deps.fsp, P = deps.pathMod, resolveInside = deps.resolveInside;

  // the real path a folder has, or will have once its missing tail is created
  async function realTarget(dir) {
    const rest = [];
    for (let cur = dir; ;) {
      try { return P.join(await fsp.realpath(cur), ...rest); }
      catch (e) {
        const up = P.dirname(cur);
        if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') || up === cur) throw e;
        rest.unshift(P.basename(cur)); cur = up;
      }
    }
  }

  async function begin(aid, rel, ctx) {
    const signal = ctx && ctx.signal;
    // the path proof alone: its restore point is started below, beside the paid call
    const proofCtx = ctx ? Object.assign({}, ctx, { checkpointMutation: undefined }) : ctx;
    const proven = await offTheClock(ctx, () => resolveInside(aid, rel, { scope: 'write', ctx: proofCtx }));
    const dir = P.dirname(proven.abs);
    const realDir = await realTarget(dir);
    const stem = P.basename(proven.abs, P.extname(proven.abs)).toLowerCase();
    let running = false, settled = Promise.resolve(), before = null;

    // the files the bytes could land on, as they are when the restore point is asked for (the exact name can come later)
    function noteVersions() {
      before = new Map();
      let names = [];
      try { names = readdirSync(dir); } catch (e) { if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR')) failNote('savefirst.versions', e); }
      for (const name of names) if (name.toLowerCase().startsWith(stem)) before.set(name.toLowerCase(), stampOf(P.join(dir, name)));
    }

    function startRestorePoint() {
      if (running || !ctx || typeof ctx.checkpointMutation !== 'function') return;
      running = true; noteVersions();
      settled = Promise.resolve()
        .then(() => ctx.checkpointMutation(proven.base, 'fs mutation', { resolvedRoot: true }))
        .catch(e => failNote('savefirst.checkpoint', e))
        .then(() => { running = false; });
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
      if (running && existsSync(abs)) await offTheClock(ctx, waitForRestorePoint);
      return Object.assign({}, proven, { abs });
    }
    // call in the same tick as the publish
    function free(abs) {
      const now = stampOf(abs);
      if (!now || (!running && (!before || before.get(P.basename(abs).toLowerCase()) === now))) return abs;
      const ext = P.extname(abs), stem = abs.slice(0, abs.length - ext.length);
      let out = abs;
      for (let n = 2; existsSync(out); n++) out = stem + '-' + n + ext;
      return out;
    }
    return { base: proven.base, startRestorePoint, target, free };
  }
  return { begin };
}

module.exports = { makeSaveFirst, oneAtATime, OFF_CLOCK_MAX_MS };
