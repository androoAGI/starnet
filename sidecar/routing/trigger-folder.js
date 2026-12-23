/* sidecar/routing/trigger-folder.js — the FOLDER line trigger's watcher core (2026-09-23).

   Polls ONE folder (top level only, not subfolders) instead of fs.watch: a poll is honest on every platform
   (fs.watch double-fires on Windows and misses network drives) and it gives "the write has settled" for free —
   a file only fires once two scans at least `settleMs` apart saw the SAME size+mtime and its mtime is itself
   older than settleMs. Temp/partial names (.tmp .part .crdownload ~$lock …) and dotfiles are ignored.

   DEDUPE is by name+mtime+size (triggers.fileKey), recorded in a durable per-trigger `seen` map the host
   persists, so a restart never refires an old file and a CHANGED file (new mtime/size) fires once more.
   ARMING baselines the folder: every file already there when a trigger is created/enabled/re-pointed, or when its
   conditions change, is recorded as seen (stamped with the arming time — trigger-runner create/update) and never fires — only files that
   land AFTER arming do.
   When not every one of them could be recorded (more than `armEntries`, or one the system would not describe), the rule goes by the
   dates of what it has no record of: neither written nor created since the arming is old and starts nothing (`oldBefore`, 12-23). The same
   once a full record has let its oldest entries go (trigger-runner.js saveSeen).

   Injected fs/path/clock only (determinism law). The host owns the timer, the seen-store and admission.

   makeFolderWatcher({ fsp, pathMod, settleMs?, maxEntries?, armEntries?, readCap? })
     baseline(dir, nowMs)                  -> Promise<{ ok, keys[], oldBefore, error? }>   oldBefore: nowMs when keys are not all of them, else 0
     leftOut(dir, seen)                    -> Promise<{ ok, keys[], at, leftAt, oldBefore, names[] }>   the old files a rule of before 0.17 has no record of
     scan(dir, seen, pending, nowMs, oldBefore, leftAt) -> Promise<{ ok, ready:[{name, abs, size, mtimeMs, key}], pending, over, names[], error? }>
       names: everything in the folder, also past the look (what the record of fired files must not forget: trigger-runner.js saveSeen)
       over: the words for a folder with more files than one look reads, or with old files that start nothing (null when there is nothing to say)
     readItem(abs, name)                   -> Promise<{ ok, binary, content, truncated, error? }> */
'use strict';
const T = require('./triggers.js');
const { note: failNote } = require('../failopen.js');

const overWords = n => 'this folder has more than ' + n + ' files, so new ones can be missed. Move finished files out of it, or choose another folder.';
/* A file MOVED in keeps both its dates, and some systems give a copy no date of its own either: those cannot be told from the old ones, so
   the rule says it. Shown while such a file is in view; true on every system. */
const oldWords = n => 'ome files here are older than this rule\'s record and start no job. An old file you add now can be left alone too. To run one, save it again. To record them all, leave at most ' + n + ' files here and press PAUSE, then RESUME.';
const OVER_RE = /^(?:this folder has more than \d+ files|some files here are (?:from before|older than) this rule)/;
function makeFolderWatcher(deps) {
  const d = deps || {};
  const fsp = d.fsp, P = d.pathMod;
  if (!fsp || !P) throw new Error('trigger-folder: fsp and pathMod are required');
  const settleMs = (typeof d.settleMs === 'number' && d.settleMs >= 0) ? d.settleMs : 2000;
  const maxEntries = (typeof d.maxEntries === 'number' && d.maxEntries > 0) ? d.maxEntries : 500;
  // arming looks further than a poll does: it is done once, and a file it does not record would start as new when room is made
  const armEntries = Math.max(maxEntries, d.armEntries > 0 ? d.armEntries : T.SEEN_MAX / 2);
  const readCap = (typeof d.readCap === 'number' && d.readCap > 0) ? d.readCap : T.CONTENT_CAP;

  async function listFiles(dir, limit) {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    const out = []; out.names = entries.map(e => e.name);
    for (const e of entries) {
      if (!e.isFile() || T.isIgnoredName(e.name)) continue;
      if (out.length >= limit) { out.over = overWords(limit); break; }
      const abs = P.join(dir, e.name);
      let st = null;
      try { st = await fsp.stat(abs); } catch (e) { st = null; if (!(e && e.code === 'ENOENT')) out.unread = true; }   // ENOENT: vanished between readdir and stat, not a file any more
      if (st && st.isFile()) out.push({ name: e.name, abs, size: st.size, mtimeMs: st.mtimeMs, bornMs: st.birthtimeMs || 0, changedMs: st.ctimeMs > 0 ? st.ctimeMs : Infinity });
    }
    return out;
  }

  async function baseline(dir, nowMs) {
    try { const files = await listFiles(dir, armEntries); return { ok: true, keys: files.map(f => T.fileKey(f.name, f)), oldBefore: files.over || files.unread ? nowMs || 0 : 0 }; }
    catch (e) { return { ok: false, keys: [], oldBefore: 0, error: (e && e.code === 'ENOENT') ? 'the folder no longer exists: ' + dir : ('cannot read the folder: ' + ((e && e.message) || e)) }; }
  }

  /* AN ARMING BEFORE 0.17 RECORDED ONLY THE FILES OF ONE LOOK, and the rest would each start a job once room is made: what the over note
     asks for. Such an arming left `maxEntries` files under one stamp, the moment it was made. Past the look, a file is old when it was
     neither written nor created (a copy is) after that moment; nobody saw it land, and the note says those can be missed. Inside the
     look, only when nothing at all happened to it since: a move changes changedMs, so a file moved in still starts.
     A RECORD THAT IS FULL has lost keys as well: 0.16 dropped the oldest, also of files still in the folder. All it lost was stamped
     before the oldest it still has, so that is the moment to go by, and what is written down now goes one before it: it is older. A file that
     was waiting for its turn looks just the same, so the rule says that these start no job, and how to run one (leftAt, their stamp). */
  async function leftOut(dir, seen) {
    const same = new Map(), stamps = Object.values(seen || {}), full = stamps.length >= T.SEEN_MAX; let at = full ? stamps.reduce((a, b) => Math.min(a, b)) : 0;
    for (const stamp of stamps) { const n = (same.get(stamp) || 0) + 1; same.set(stamp, n); if (n >= maxEntries && stamp > at) at = stamp; }
    if (!at) return { ok: true, keys: [], at, oldBefore: 0 };
    let files;
    try { files = await listFiles(dir, armEntries); } catch (e) { void e; return { ok: false, keys: [], at, oldBefore: 0 }; }   // the scan that follows says why
    const old = files.filter((f, i) => Math.max(f.mtimeMs, f.bornMs, i < maxEntries ? f.changedMs : 0) <= at).map(f => T.fileKey(f.name, f)).filter(k => !Object.prototype.hasOwnProperty.call(seen, k));
    return { ok: true, at: full ? at - 1 : at, leftAt: full && old.length ? at - 1 : 0, keys: old, oldBefore: files.over || files.unread ? at : 0, names: files.names };
  }

  /* scan — `seen` is a key->firedAt map (read-only here), `pending` the previous scan's name->{size,mtimeMs,since}.
     Returns the files that have SETTLED and were never seen, plus the next pending map to carry forward. */
  async function scan(dir, seen, pending, nowMs, oldBefore, leftAt) {
    let files, left = false;
    try { files = await listFiles(dir, maxEntries); }
    catch (e) { return { ok: false, ready: [], pending: new Map(), error: (e && e.code === 'ENOENT') ? 'the folder no longer exists: ' + dir : ('cannot read the folder: ' + ((e && e.message) || e)) }; }
    const prev = pending instanceof Map ? pending : new Map();
    const next = new Map(), ready = [];
    for (const f of files) {
      const key = T.fileKey(f.name, f);
      if (seen && Object.prototype.hasOwnProperty.call(seen, key)) { if (leftAt && seen[key] === leftAt) left = true; continue; }
      if (oldBefore && Math.max(f.mtimeMs, f.bornMs) < oldBefore) { left = true; continue; }
      const p = prev.get(f.name);
      const same = !!(p && p.size === f.size && p.mtimeMs === f.mtimeMs);
      const since = same ? p.since : nowMs;
      next.set(f.name, { size: f.size, mtimeMs: f.mtimeMs, since });
      if (same && (nowMs - since) >= settleMs && (nowMs - f.mtimeMs) >= settleMs) ready.push({ name: f.name, abs: f.abs, size: f.size, mtimeMs: f.mtimeMs, key });
    }
    return { ok: true, ready, pending: next, names: files.names, over: left ? (files.over ? files.over + ' S' : 's') + oldWords(armEntries) : files.over || null };
  }

  async function readItem(abs, name) {
    let fh = null;
    try {
      fh = await fsp.open(abs, 'r');
      const buf = Buffer.alloc(readCap + 1);
      const r = await fh.read(buf, 0, readCap + 1, 0);
      const got = buf.subarray(0, r.bytesRead);
      if (T.looksBinary(name, got)) return { ok: true, binary: true, content: '', truncated: false };
      const truncated = got.length > readCap;
      let text = got.subarray(0, Math.min(got.length, readCap)).toString('utf8');
      if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
      return { ok: true, binary: false, content: text, truncated };
    } catch (e) {
      return { ok: false, binary: false, content: '', truncated: false, error: 'cannot read ' + name + ': ' + ((e && e.code) || (e && e.message) || e) };
    } finally {
      if (fh) { try { await fh.close(); } catch (e) { failNote('trigger.folder.close', e); } }
    }
  }

  return { baseline, leftOut, scan, readItem, settleMs };
}

/* makeFolderPolicy — may this folder be watched? The SAME jail the station already applies to paths a user
   names: pathtrust's hardlines (no NUL, no UNC/network path, never inside .git, never a .env), must exist, must
   be a directory, judged by its REALPATH (a junction/symlink cannot smuggle a system dir in). Then:
     • never a whole drive / filesystem root, never a system folder (Windows, Program Files, ProgramData,
       /etc, /usr, /System …), never inside the station's own data (WORKSPACES — agents write there, a line
       that fed on its own output would loop);
     • it must sit inside the owner's HOME folder or inside a project folder they already added (the blessed
       roots) — the same two places the station treats as the owner's own ground. Home itself is too broad.
   deps: { fsp, pathMod, hardlineReason(raw, resolved)->reason|null, homeRoots()->[abs], blessedRoots()->[abs],
           forbiddenRoots()->[abs], systemRoots()->[abs], lineRoots()->[abs] (every line's working folder), winish:bool }
   A folder equal to or inside a LINE's working folder (its trusted project — where that line's stages write) is
   refused too: the line would feed on its own output. The runner re-asks this at every fire (lineOutputError).
   check(raw) -> Promise<{ ok:true, path:<realpath> } | { ok:false, code, error }> — never throws. */
const lineOutputError = (root) => 'that folder is inside ' + root + ', the working folder a line\'s stages write to — the line would feed on its own output. Choose a folder outside it.';
function makeFolderPolicy(deps) {
  const d = deps || {};
  const fsp = d.fsp, P = d.pathMod;
  if (!fsp || !P) throw new Error('trigger-folder policy: fsp and pathMod are required');
  const winish = d.winish === true;
  /* FAIL CLOSED (2026-09-24): a root reader that THROWS answers null, never [] — an empty system/forbidden list
     would silently skip the very checks that keep the Windows folder and the station's own data out. check() refuses on null. */
  const list = fn => { try { return (typeof fn === 'function' ? fn() : []) || []; } catch (e) { failNote('trigger.folder.policy.roots', e); return null; } };
  const hardline = typeof d.hardlineReason === 'function' ? d.hardlineReason : () => null;
  const norm = s => { let v = P.resolve(String(s)); const root = P.parse(v).root; while (v.length > root.length && /[\\/]$/.test(v)) v = v.slice(0, -1); return winish ? v.toLowerCase() : v; };
  function inside(child, parent) {
    const c = norm(child), p = norm(parent);
    if (c === p) return true;
    const rel = P.relative(p, c);
    return !!rel && !rel.startsWith('..') && !P.isAbsolute(rel);
  }
  // the REALPATH or null: an unresolvable path is refused, never judged by its unresolved spelling (a junction the
  // jail cannot see through could otherwise smuggle a system folder past every check below)
  async function realOr(p) { try { return await fsp.realpath(p); } catch (e) { failNote('trigger.folder.policy.realpath', e); return null; } }

  async function check(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return { ok: false, code: 'missing', error: 'choose a folder to watch' };
    if (!P.isAbsolute(s)) return { ok: false, code: 'relative', error: 'enter the full folder path (e.g. C:\\Users\\you\\Drops or /home/you/drops)' };
    const hr = hardline(s, P.resolve(s));
    if (hr) return { ok: false, code: 'hardline', error: hr };
    let st;
    try { st = await fsp.stat(s); } catch (e) { void e; return { ok: false, code: 'missing', error: 'that folder does not exist: ' + s }; }
    if (!st.isDirectory()) return { ok: false, code: 'notdir', error: 'that path is a file, not a folder: ' + s };
    const real = await realOr(P.resolve(s));
    if (!real) return { ok: false, code: 'unresolved', error: 'the folder\'s real location could not be resolved — refused: ' + s };
    const rhr = hardline(real, real);
    if (rhr) return { ok: false, code: 'hardline', error: rhr };
    if (norm(real) === norm(P.parse(real).root)) return { ok: false, code: 'system', error: 'a whole drive cannot be watched — choose a specific folder' };
    const sysRoots = list(d.systemRoots), forbidden = list(d.forbiddenRoots);
    if (!sysRoots || !forbidden) return { ok: false, code: 'policy', error: 'the station could not read its protected-folder list — refused (try again)' };
    for (const sys of sysRoots) if (sys && inside(real, sys)) return { ok: false, code: 'system', error: 'system folders cannot be watched: ' + real };
    for (const f of forbidden) if (f && inside(real, f)) return { ok: false, code: 'station', error: 'the station\'s own data folder cannot be watched (agents write there): ' + real };
    // A LINE'S OWN OUTPUT (sweep 2026-09-25): a folder equal to or inside the working folder a line's stages write to
    // (its trusted project) would feed that line its own results — a loop that spends on every file it writes.
    const lineRoots = list(d.lineRoots);
    if (!lineRoots) return { ok: false, code: 'policy', error: 'the station could not read its lines\' working folders — refused (try again)' };
    for (const lr of lineRoots) if (lr && inside(real, lr)) return { ok: false, code: 'lineoutput', error: lineOutputError(lr) };
    const homes = (list(d.homeRoots) || []).filter(Boolean);
    for (const h of homes) if (norm(real) === norm(h)) return { ok: false, code: 'broad', error: 'your whole home folder is too broad — choose a specific folder inside it' };
    const blessed = (list(d.blessedRoots) || []).filter(Boolean);
    const allowed = homes.some(h => inside(real, h)) || blessed.some(b => inside(real, b));
    if (!allowed) return { ok: false, code: 'outside', error: 'only folders inside your home folder or a project you added can be watched: ' + real };
    return { ok: true, path: real };
  }
  return { check, inside };
}

module.exports = { makeFolderWatcher, makeFolderPolicy, lineOutputError, OVER_RE };
