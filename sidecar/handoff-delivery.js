/* sidecar/handoff-delivery.js — THE BELT DELIVERS THE BOX (crew hand-off lane, 2026-11-30; GitHub #185, #189 B7).

   A file one agent saved in its PRIVATE workspace used to reach the next stage as a READ GRANT: one exact path, readable
   by fs.read for one run. Everything else the next stage does with a file refused it — browser.upload, channel.send and
   web_request ${file:} read through the egress reader (own workspace / own project only), fs.list cannot list a folder
   the grant does not cover, a shell cannot reach it, and the grant died with the run, so the lead's next message (or a
   background worker that finished after the lead's run) could not open what its crew made. The Etsy / TikTok pipelines in
   the reports broke exactly there: "the next stage can't read it".

   A hand-off now DELIVERS: each handed file that lies in ANOTHER agent's private workspace is copied into the receiving
   agent's own workspace, at

       <workspaces>/<recipient>/handoff/<sender>/<the sender's own relative path>

   and the copy is proven (sha256 of the bytes read back equals the source's) before the receiving run starts. The copy is
   the recipient's own file: every tool reads it, it can be uploaded or sent, and it is still there next turn. A file in a
   folder the recipient already reaches (its run's project) is NOT copied, and neither is the recipient's own file. A file
   from outside every workspace that the recipient does NOT reach (a lead's Downloads file) is copied too, when the caller
   names the recipient's reach (below). Nothing here grants anything: the caller hands only paths the host already proved
   (RunPaths.locateProduced, or the lead's own path-trust read guard), and this module re-proves each source is a regular
   file on a local absolute path.

   SAFETY: the destination folder is created inside the recipient's REAL workspace and re-proven after mkdir (a planted
   link named handoff/ cannot carry the write out); an existing link at the destination is removed, never followed;
   bytes are streamed into an exclusively created file and proven by sha256 (copyProven). Bounded: MAX_FILES per delivery, MAX_FILE_BYTES per
   file, MAX_TOTAL_BYTES per delivery. A file over a bound, or one that fails, is reported in `skipped` with why — never
   silently dropped — and keeps its read grant, so fs.read still reaches it.

   deliver({ fsp, pathMod, workspaces, to, files, reachable?, from?, maxFileBytes?, maxTotalBytes? })
     -> { delivered: [{ from, source, local, rel, bytes, sha256 }], skipped: [{ source, why }] }
   reachable: the folders the recipient already reaches (its run's project root). Given, a file there is never copied and a
     file outside every workspace AND outside them is copied too, to handoff/<from>/_files/<folder hash>/<name> (`from` names
     who handed it; default 'crew'). Absent, a file outside the workspaces is taken for a project file and left alone.
   note(result) -> the [HANDED FILES] block the receiving run reads ('' when nothing was handed). */
'use strict';
const crypto = require('node:crypto');
const FailOpen = require('./failopen.js');   // a swallowed error leaves a trace (failopen-ratchet)

const MAX_FILES = 64;
const MAX_FILE_BYTES = 512 * 1024 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;
const DIR = 'handoff';
const OUTSIDE = '_files';   // handoff/<from>/_files/<folder hash>/<name>: a handed file from outside every workspace
const ID_RX = /^[A-Za-z0-9_-]{1,40}$/;

function makeInside(P) {
  const fold = s => (P.sep === '\\' ? String(s).toLowerCase() : String(s));
  return (abs, base) => { const a = fold(P.resolve(abs)), b = fold(P.resolve(base)); return a === b || a.indexOf(b + P.sep) === 0; };
}

async function sha256File(fsp, file) {
  const h = crypto.createHash('sha256');
  const fh = await fsp.open(file, 'r');
  try {
    const buf = Buffer.allocUnsafe(1024 * 1024);
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, null);
      if (!bytesRead) break;
      h.update(bytesRead === buf.length ? buf : buf.subarray(0, bytesRead));
    }
  } finally { await fh.close(); }
  return h.digest('hex');
}

/* the copy: whatever is at dest goes first (a link is removed, never written through), then the bytes are streamed into an
   EXCLUSIVELY created file through FileHandles (the persist lint's owned-protocol writer: no temp + rename, and nothing ever
   holds a whole video in memory), fsynced, and read back. Proven twice: the bytes streamed and the bytes on disk both hash to
   the source's sha256 taken before the copy (a source that changed mid-copy, or a short write, fails it). A failed copy is
   removed. Nothing reads a hand-off copy before deliver() returns, so the copy needs no atomic rename to be safe. */
async function copyProven(fsp, src, dest, sha256) {
  for (let attempt = 0; ; attempt++) {
    await fsp.rm(dest, { recursive: true, force: true });
    let out;
    try { out = await fsp.open(dest, 'wx'); }
    catch (e) { if (e && e.code === 'EEXIST' && attempt < 2) continue; throw e; }   // another delivery raced us to the name
    let ok = false;
    try {
      const h = crypto.createHash('sha256');
      const inp = await fsp.open(src, 'r');
      try {
        const buf = Buffer.allocUnsafe(1024 * 1024);
        for (;;) {
          const { bytesRead } = await inp.read(buf, 0, buf.length, null);
          if (!bytesRead) break;
          h.update(buf.subarray(0, bytesRead));
          let off = 0;
          while (off < bytesRead) {
            const { bytesWritten } = await out.write(buf, off, bytesRead - off);
            if (!bytesWritten) throw new Error('the copy made no write progress');
            off += bytesWritten;
          }
        }
      } finally { await inp.close(); }
      await out.sync();
      if (h.digest('hex') !== sha256) throw new Error('the file changed while it was being handed');
      ok = true;
    } finally {
      await out.close();
      if (!ok) { try { await fsp.rm(dest, { force: true }); } catch (e) { FailOpen.note('handoff.partial-cleanup', e); } }
    }
    if (await sha256File(fsp, dest) !== sha256) { try { await fsp.rm(dest, { force: true }); } catch (e) { FailOpen.note('handoff.mismatch-cleanup', e); } throw new Error('the copy did not read back the same bytes'); }
    return;
  }
}

// create base/seg1/seg2/… refusing any segment that already exists as a link (or as a non-folder): -> the real final folder, or ''
async function mkdirNoLinks(fsp, P, base, segments) {
  let cur = base;
  for (const seg of segments) {
    cur = P.join(cur, seg);
    let st = null;
    try { st = await fsp.lstat(cur); } catch (e) { if (!e || e.code !== 'ENOENT') throw e; }
    if (!st) {
      try { await fsp.mkdir(cur); } catch (e) { if (!e || e.code !== 'EEXIST') throw e; }
      st = await fsp.lstat(cur);
    }
    if (st.isSymbolicLink() || !st.isDirectory()) return '';
  }
  return fsp.realpath(cur);
}

async function deliver(o) {
  const x = o || {};
  const fsp = x.fsp, P = x.pathMod || require('node:path');
  const out = { delivered: [], skipped: [] };
  if (!fsp || typeof x.workspaces !== 'string' || !x.workspaces) return out;
  const to = String(x.to || '');
  if (!ID_RX.test(to)) return out;
  const inside = makeInside(P);
  let wsReal = '';
  try { wsReal = await fsp.realpath(x.workspaces); } catch (_) { return out; }
  // the folders the recipient already reaches (its run's project): a file there is never copied. Absent = the old rule.
  const reach = [];
  for (const r of (Array.isArray(x.reachable) ? x.reachable : [])) {
    if (typeof r !== 'string' || !r.trim() || !P.isAbsolute(r)) continue;
    try { reach.push(await fsp.realpath(r)); } catch (e) { if (!e || e.code !== 'ENOENT') FailOpen.note('handoff.reach', e); }   // a project folder that is gone reaches nothing
  }
  const seen = new Set();
  let total = 0;
  const maxFile = Number.isFinite(x.maxFileBytes) && x.maxFileBytes >= 0 ? x.maxFileBytes : MAX_FILE_BYTES;
  const maxTotal = Number.isFinite(x.maxTotalBytes) && x.maxTotalBytes >= 0 ? x.maxTotalBytes : MAX_TOTAL_BYTES;
  for (const raw of (Array.isArray(x.files) ? x.files : [])) {
    const source = String(raw == null ? '' : raw).trim();
    if (!source || seen.has(source)) continue;
    seen.add(source);
    if (out.delivered.length >= MAX_FILES) { out.skipped.push({ source, why: 'more than ' + MAX_FILES + ' files were handed at once' }); continue; }
    try {
      if (!P.isAbsolute(source) || /^[\\/]{2}/.test(source)) { out.skipped.push({ source, why: 'not a local absolute path' }); continue; }
      const real = await fsp.realpath(source);
      const st = await fsp.stat(real);
      if (!st.isFile()) { out.skipped.push({ source, why: 'not a file' }); continue; }
      // a file the recipient already reaches (its own project) is left where it is
      if (reach.some(r => inside(real, r))) continue;
      let from, tail;
      if (inside(real, wsReal)) {
        const parts = P.relative(wsReal, real).split(P.sep);
        from = parts[0] || '';
        if (!ID_RX.test(from) || parts.length < 2) { out.skipped.push({ source, why: 'not inside an agent workspace' }); continue; }
        if (from.toLowerCase() === to.toLowerCase()) continue;   // the recipient's own file is its own
        const rel = parts.slice(1);
        // a file the recipient already holds as a delivery (handoff/<x>/… of the SENDER) keeps its sender's path, never nests deeper
        tail = (rel[0] === DIR && rel.length > 2) ? rel.slice(2) : rel;
      } else if (reach.length || Array.isArray(x.reachable)) {
        /* A FILE FROM OUTSIDE EVERY WORKSPACE that the recipient does not reach (a lead's Downloads file, another project's file):
           the caller proved it readable (the lead's own read guard), so it is delivered too, under handoff/<from>/_files/<folder>/
           <name>. <folder> is a short hash of the file's real folder, so two files with one name never collide and handing the
           same file again refreshes the same copy. */
        from = x.from && ID_RX.test(String(x.from)) ? String(x.from) : 'crew';
        const folder = P.sep === '\\' ? P.dirname(real).toLowerCase() : P.dirname(real);
        tail = [OUTSIDE, crypto.createHash('sha256').update(folder).digest('hex').slice(0, 8), P.basename(real)];
      } else continue;   // a caller that names no reach keeps the old rule: a file outside the workspaces is a project file
      if (tail.some(s => !s || s === '.' || s === '..')) { out.skipped.push({ source, why: 'an unsafe file name' }); continue; }
      if (st.size > maxFile) { out.skipped.push({ source, why: 'larger than ' + Math.round(maxFile / 1048576) + ' MB (read it at its path)' }); continue; }
      if (total + st.size > maxTotal) { out.skipped.push({ source, why: 'this hand-off already carries ' + Math.round(maxTotal / 1048576) + ' MB (read it at its path)' }); continue; }

      const own = P.join(wsReal, to);
      await fsp.mkdir(own, { recursive: true });
      const ownReal = await fsp.realpath(own);
      if (!inside(ownReal, wsReal)) { out.skipped.push({ source, why: 'the receiving workspace is not inside the station' }); continue; }
      // ONE SEGMENT AT A TIME, never mkdir -p: a recursive mkdir walks THROUGH a planted link (handoff/ -> elsewhere) and creates
      // folders outside the workspace before any check could see them (handoff-delivery.test caught exactly that)
      const destDirReal = await mkdirNoLinks(fsp, P, ownReal, [DIR, from].concat(tail.slice(0, -1)));
      if (!destDirReal || !inside(destDirReal, P.join(ownReal, DIR))) { out.skipped.push({ source, why: 'the hand-off folder is a link out of the workspace' }); continue; }
      const finalDest = P.join(destDirReal, tail[tail.length - 1]);
      const sha256 = await sha256File(fsp, real);
      await copyProven(fsp, real, finalDest, sha256);
      total += st.size;
      out.delivered.push({ from, source, local: finalDest, rel: [DIR, from].concat(tail).join('/'), bytes: st.size, sha256 });
    } catch (e) {
      out.skipped.push({ source, why: e && e.code === 'ENOENT' ? 'the file is no longer there' : String((e && e.message) || e).slice(0, 160) });
    }
  }
  return out;
}

/* the block the receiving run reads — what was handed, where its own copy is, and what was not delivered (and why) */
function note(result) {
  const r = result || {};
  const d = Array.isArray(r.delivered) ? r.delivered : [], s = Array.isArray(r.skipped) ? r.skipped : [];
  if (!d.length && !s.length) return '';
  const lines = ['[HANDED FILES — files your crew handed you. Each was copied into YOUR workspace and checked byte for byte before this run started: use YOUR copy with any tool (fs_read, upload, send, shell). The path on the left is where the sender saved it.]'];
  for (const f of d.slice(0, MAX_FILES)) lines.push('- ' + f.source + '  →  ' + f.local + '  (from ' + f.from + ', ' + f.bytes + ' bytes)');
  for (const f of s.slice(0, 20)) lines.push('- NOT DELIVERED: ' + f.source + ' — ' + f.why);
  return lines.join('\n');
}

module.exports = { deliver, note, MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES, DIR };
