/* node test/handoff-delivery.test.js — THE BELT DELIVERS THE BOX (sidecar/handoff-delivery.js; GitHub #185, #189 B7).

   A handed file in ANOTHER agent's private workspace is COPIED into the receiving agent's own handoff/<sender>/ folder and
   proven byte for byte; a project file, the recipient's own file and a missing file are never copied (the last is said);
   a planted link cannot carry the write out of the recipient's workspace; an existing link at the destination is replaced,
   never written through; the size bounds refuse with why; the run's note names every copy and every refusal. Real temp
   folders, no sidecar. */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const H = require('../sidecar/handoff-delivery.js');

const sha = b => crypto.createHash('sha256').update(b).digest('hex');

(async () => {
  const top = fs.mkdtempSync(path.join(os.tmpdir(), 'handoff-delivery-'));
  const WS = path.join(top, 'workspaces');
  const project = path.join(top, 'project');
  const outside = path.join(top, 'outside');
  for (const d of [path.join(WS, 'writer', 'drafts'), path.join(WS, 'lead'), project, outside]) fs.mkdirSync(d, { recursive: true });
  try {
    const brief = path.join(WS, 'writer', 'drafts', 'brief.md');
    const png = path.join(WS, 'writer', 'cover.png');
    const own = path.join(WS, 'lead', 'mine.txt');
    const proj = path.join(project, 'shared.txt');
    fs.writeFileSync(brief, 'BRIEF_BYTES_42');
    fs.writeFileSync(png, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]));
    fs.writeFileSync(own, 'mine');
    fs.writeFileSync(proj, 'project file');

    // ---- 1. a worker's files reach the lead as the lead's OWN copies, proven ----
    const r = await H.deliver({ fsp, pathMod: path, workspaces: WS, to: 'lead', files: [brief, png, own, proj, path.join(WS, 'writer', 'gone.md')] });
    A.eq(r.delivered.length, 2, 'the two files in the writer\'s workspace are delivered: ' + JSON.stringify(r));
    const d0 = r.delivered.find(x => x.source === brief);
    A.ok(d0 && d0.local === path.join(fs.realpathSync(WS), 'lead', 'handoff', 'writer', 'drafts', 'brief.md'), 'the copy keeps the sender\'s own relative path under handoff/<sender>/: ' + (d0 && d0.local));
    A.eq(fs.readFileSync(d0.local, 'utf8'), 'BRIEF_BYTES_42', 'the copy holds the same bytes');
    A.eq(d0.sha256, sha(fs.readFileSync(brief)), 'its receipt carries the source\'s sha256');
    A.eq([d0.from, d0.bytes, d0.rel], ['writer', 14, 'handoff/writer/drafts/brief.md'], 'and who sent it, its size and its workspace-relative name');
    const d1 = r.delivered.find(x => x.source === png);
    A.ok(d1 && Buffer.compare(fs.readFileSync(d1.local), fs.readFileSync(png)) === 0, 'a binary file arrives byte for byte');
    A.ok(!r.delivered.some(x => x.source === own) && !r.skipped.some(x => x.source === own), 'the recipient\'s own file is neither copied nor refused');
    A.ok(!r.delivered.some(x => x.source === proj) && !r.skipped.some(x => x.source === proj), 'a project file is left where every agent in the project reaches it');
    const gone = r.skipped.find(x => /gone\.md$/.test(x.source));
    A.ok(gone && /no longer there/.test(gone.why), 'a missing file is SAID, never dropped: ' + JSON.stringify(gone));
    A.eq(fs.readdirSync(path.join(WS, 'lead', 'handoff', 'writer', 'drafts')), ['brief.md'], 'no temp file is left beside the copy');

    // ---- 2. the next hand-off refreshes the copy (the belt carries the newest box) ----
    fs.writeFileSync(brief, 'BRIEF_V2');
    const r2 = await H.deliver({ fsp, pathMod: path, workspaces: WS, to: 'lead', files: [brief] });
    A.eq(fs.readFileSync(r2.delivered[0].local, 'utf8'), 'BRIEF_V2', 'a later hand-off of the same file replaces the copy');

    // ---- 3. a copy handed on again keeps its first sender's path (lead → designer: handoff/lead/drafts/brief.md, never nested deeper) ----
    const r3 = await H.deliver({ fsp, pathMod: path, workspaces: WS, to: 'designer', files: [d0.local] });
    A.eq(r3.delivered[0] && r3.delivered[0].rel, 'handoff/lead/drafts/brief.md', 'a re-handed copy keeps the sender\'s relative path: ' + JSON.stringify(r3));

    // ---- 4. a planted link named handoff/ cannot carry the write out of the recipient's workspace ----
    fs.mkdirSync(path.join(WS, 'mallory'), { recursive: true });
    let linked = true;
    try { fs.symlinkSync(outside, path.join(WS, 'mallory', 'handoff'), 'junction'); } catch (_) { linked = false; }
    if (linked) {
      const r4 = await H.deliver({ fsp, pathMod: path, workspaces: WS, to: 'mallory', files: [brief] });
      A.eq(r4.delivered.length, 0, 'nothing is delivered through a linked handoff/ folder');
      A.ok(r4.skipped[0] && /link out of the workspace/.test(r4.skipped[0].why), 'and why is said: ' + JSON.stringify(r4.skipped));
      A.eq(fs.readdirSync(outside), [], 'nothing landed outside the workspace');
    } else console.log('(link creation not permitted here: the planted-folder check is skipped)');

    // ---- 5. an existing link at the destination file is replaced, never written through ----
    const victim = path.join(outside, 'victim.txt');
    fs.writeFileSync(victim, 'untouched');
    const destFile = path.join(WS, 'lead', 'handoff', 'writer', 'cover.png');
    fs.rmSync(destFile, { force: true });
    let fileLinked = true;
    try { fs.symlinkSync(victim, destFile, 'file'); } catch (_) { fileLinked = false; }
    if (fileLinked) {
      const r5 = await H.deliver({ fsp, pathMod: path, workspaces: WS, to: 'lead', files: [png] });
      A.eq(r5.delivered.length, 1, 'the file is delivered');
      A.eq(fs.readFileSync(victim, 'utf8'), 'untouched', 'the link\'s target was never written');
      A.ok(!fs.lstatSync(destFile).isSymbolicLink(), 'the destination is a real file now');
    } else console.log('(file links not permitted here: the destination-link check is skipped)');

    // ---- 6. the bounds refuse with why, and the file keeps its grant (the caller's) ----
    const big = await H.deliver({ fsp, pathMod: path, workspaces: WS, to: 'lead', files: [brief, png], maxFileBytes: 4 });
    A.eq(big.delivered.length, 0, 'a file over the per-file bound is not copied');
    A.ok(big.skipped.length === 2 && big.skipped.every(x => /larger than/.test(x.why)), 'each says why: ' + JSON.stringify(big.skipped));
    const tot = await H.deliver({ fsp, pathMod: path, workspaces: WS, to: 'lead', files: [brief, png], maxTotalBytes: 9 });
    A.eq([tot.delivered.length, tot.skipped.length], [1, 1], 'the per-hand-off total stops the second file');
    A.ok(/already carries/.test(tot.skipped[0].why), 'and says so');

    // ---- 7. inputs the station never hands ----
    const bad = await H.deliver({ fsp, pathMod: path, workspaces: WS, to: 'lead', files: ['relative.md', '\\\\server\\share\\x', path.join(WS, 'writer')] });
    A.eq(bad.delivered.length, 0, 'a relative path, a network path and a folder are never copied');
    A.eq(bad.skipped.map(x => x.why), ['not a local absolute path', 'not a local absolute path', 'not a file'], 'each is said');
    const noone = await H.deliver({ fsp, pathMod: path, workspaces: WS, to: '../lead', files: [brief] });
    A.eq(noone.delivered.length + noone.skipped.length, 0, 'an unsafe recipient id receives nothing');

    // ---- 7b. a file from OUTSIDE every workspace (a lead's Downloads file) is delivered when the caller names the recipient's reach ----
    {
      const elsewhere = path.join(top, 'elsewhere'), other = path.join(top, 'elsewhere2');
      fs.mkdirSync(elsewhere, { recursive: true }); fs.mkdirSync(other, { recursive: true });
      const photo = path.join(elsewhere, 'photo.png'), photo2 = path.join(other, 'photo.png');
      fs.writeFileSync(photo, Buffer.from([1, 2, 3, 4, 5])); fs.writeFileSync(photo2, 'second photo');
      const old = await H.deliver({ fsp, pathMod: path, workspaces: WS, to: 'designer', files: [photo] });
      A.eq([old.delivered.length, old.skipped.length], [0, 0], 'a caller that names no reach keeps the old rule: an outside file is left alone');
      const r7 = await H.deliver({ fsp, pathMod: path, workspaces: WS, to: 'designer', files: [photo, photo2, proj], reachable: [project], from: 'lead' });
      A.eq(r7.delivered.length, 2, 'both outside files are delivered; the project file is not: ' + JSON.stringify(r7));
      const c1 = r7.delivered.find(x => x.source === photo), c2 = r7.delivered.find(x => x.source === photo2);
      A.ok(c1 && /^handoff\/lead\/_files\/[0-9a-f]{8}\/photo\.png$/.test(c1.rel), 'under handoff/<from>/_files/<folder>/<name>: ' + (c1 && c1.rel));
      A.ok(c1 && Buffer.compare(fs.readFileSync(c1.local), fs.readFileSync(photo)) === 0 && c1.from === 'lead', 'with the same bytes, from the one who handed it');
      A.ok(c2 && c2.local !== c1.local && fs.readFileSync(c2.local, 'utf8') === 'second photo', 'two files with one name never collide');
      A.ok(!r7.delivered.some(x => x.source === proj) && !r7.skipped.some(x => x.source === proj), 'a file in the recipient\'s own project is left where it reaches it');
      fs.writeFileSync(photo, 'edited');
      const again = await H.deliver({ fsp, pathMod: path, workspaces: WS, to: 'designer', files: [photo], reachable: [project], from: 'lead' });
      A.eq([again.delivered[0] && again.delivered[0].local, fs.readFileSync(c1.local, 'utf8')], [c1.local, 'edited'], 'handing the same file again refreshes the same copy');
      const r7b = await H.deliver({ fsp, pathMod: path, workspaces: WS, to: 'designer', files: [photo], reachable: [project], from: '../x' });
      A.ok(/^handoff\/crew\/_files\//.test(r7b.delivered[0] && r7b.delivered[0].rel), 'an unsafe sender name falls back to crew');
    }

    // ---- 8. the run's note: every copy and every refusal, nothing when nothing was handed ----
    const note = H.note(r);
    A.ok(/^\[HANDED FILES/.test(note), 'the note opens with its header');
    A.ok(note.indexOf(brief + '  →  ' + d0.local) >= 0, 'it names the sender\'s path and the recipient\'s copy');
    A.ok(/NOT DELIVERED: .*gone\.md — the file is no longer there/.test(note), 'and every file that was not delivered, with why');
    A.eq(H.note({ delivered: [], skipped: [] }), '', 'no hand-off, no note');
  } finally {
    try { fs.rmSync(top, { recursive: true, force: true }); } catch (_) {}
  }
  A.report('handoff-delivery.test');
})().catch(e => { console.log('FAIL: handoff-delivery.test threw — ' + (e && e.stack || e)); process.exit(1); });
