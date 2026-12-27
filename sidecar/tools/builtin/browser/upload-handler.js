/* sidecar/tools/builtin/browser/upload-handler.js — Staged-upload egress handler, per-run
   ownership tracking, browser.upload execution, and the pre/post-action staged-upload gate. */
'use strict';

const { note: failNote } = require('../../../failopen.js');
const EgressFiles = require('../../../egress-files.js');
const RunPaths = require('../../../run-paths.js');
const { fenceExternal } = require('../../fence.js');
const UploadStage = require('../upload-stage.js');

/* AN UPLOAD IS A FILE LEAVING THE STATION (review round 3, M-B). Every upload path goes through
   the ONE egress reader (sidecar/egress-files.js) in stage mode: the file's real path must lie
   in this run's own private workspace or its own approved project root, the credential/repository
   floor holds on every spelling, and a file with more than one name (a hard link) is refused.
   Copies live in a station-owned staging root outside every jail and are re-verified before every
   later browser action that can submit or read. */
const OBSERVES = /^browser\.(snapshot|find|wait|tabs|console|inspect|network|get_text|vision|screenshot|pdf|test_snapshot|test_state|attach|detach|reset|intercept)$/;

// #104: only a complete look can say "nothing happened": an ancestor frame this page cannot read leaves it partial
const pageSilent = r => !!(r && r.pageReaction && !r.pageReaction.partial && !r.pageReaction.domChanges && !r.pageReaction.requests);

function makeUploadHandler(ctx) {
  const { deps, session, canSaveShots, shotFsp, shotPath, shotRoot, runPathsOf } = ctx;

  const uploadEgress = deps.egress && typeof deps.egress.readFor === 'function' ? deps.egress
    : (canSaveShots ? EgressFiles.makeEgressReader({ fsp: shotFsp, pathMod: shotPath, workspaces: shotRoot }) : null);
  const uploadMaxBytes = Number(deps.uploadMaxBytes) > 0 ? Number(deps.uploadMaxBytes) : EgressFiles.STAGE_MAX_BYTES;

  function navEpochNow() {
    const i = session && session._internals;
    return i && typeof i.navEpoch === 'function' ? i.navEpoch() : null;
  }

  let ownStage = null;
  const usedStages = new Set();   // the registries this run's tools touched (the host's run-end release reaches only these)
  const ownCopies = new Set();    // ...and the copies this run's browser.upload put in them (the only ones its end releases)

  function stageNow() {
    let st = null;
    try { st = session.uploadStage; } catch (e) { failNote('browser.upload.stage', e); }
    if (!UploadStage.isUploadStage(st)) {
      // a session with no registry of its own (an injected rig): one for this tool set, over the session's own methods
      if (!ownStage) {
        ownStage = UploadStage.makeUploadStage({
          docAlive: doc => (typeof session.uploadDocAlive === 'function' ? session.uploadDocAlive(doc) : null),
          clearInputs: (doc, paths, opts) => (typeof session.clearStagedInputs === 'function' ? session.clearStagedInputs(doc, paths, opts) : null),
          clearByRef: ref => (typeof session.clearUpload === 'function' ? session.clearUpload(ref) : null),
          navEpoch: navEpochNow, keepMs: deps.uploadKeepMs, sweepMs: deps.uploadSweepMs, maxLive: deps.uploadMaxLive, maxLiveBytes: deps.uploadMaxLiveBytes
        });
      }
      st = ownStage;
    }
    usedStages.add(st);
    return st;
  }

  /* THE HOST'S REPLY / RUN END (index.js runOnceCore). Releases only the copies this run's own
     browser.upload selected; a copy whose page is alive is kept, a copy whose page is gone is dropped. */
  async function releaseUploads() { for (const st of Array.from(usedStages)) await st.release(ownCopies); }

  /* DOES THIS BROWSER OUTLIVE THE RUN? A tool set's OWN browser closes at run end, and so does
     the private one a COMMS run gets while another run drives the station (outlivesRun false). */
  const outlivesRun = () => !!deps.session && session.outlivesRun !== false;
  // a refusal the host wrote (no page bytes): it never taints the run, and its tool line shows why (P2)
  const uploadRefusal = msg => Object.assign(new Error(msg), { hostAuthored: true });

  async function runUpload(a, ctx) {
    if (!uploadEgress) throw uploadRefusal('browser.upload needs a workspace; this run has none');
    const aid = (ctx && ctx.agentId) || 'agent';
    const rels = Array.isArray(a.paths) ? a.paths : [a.paths];
    if (!rels.length || rels.some(p => typeof p !== 'string' || !p.trim())) throw uploadRefusal('browser.upload needs at least one non-empty file path');
    const shelf = runPathsOf(ctx) || (ctx && RunPaths.isRunPaths(ctx.paths) ? ctx.paths : null);
    if (!shelf || !shelf.jail) throw uploadRefusal('browser.upload needs a workspace; this run has none');
    const P = shotPath || require('node:path');
    // the staged copy lives in a STATION-OWNED root OUTSIDE this agent's jail (review round 5), under a per-agent
    // subfolder — never <jail>/.upload-staging, a folder a same-run process could find and swap
    const stageDir = typeof uploadEgress.stageDirFor === 'function' ? uploadEgress.stageDirFor(aid) : null;
    if (!stageDir) throw uploadRefusal('browser.upload needs a workspace; this run has none');
    const stage = stageNow();
    // STRICTLY BOUNDED (Codex A3-CAP-01): a selection over the registry's bound (32 files, 1 GB) is refused whole,
    // before a byte is staged when the count says so, else as soon as the staged bytes pass it
    const maxLive = Number(stage.maxLive) > 0 ? Number(stage.maxLive) : Infinity, maxLiveBytes = Number(stage.maxLiveBytes) > 0 ? Number(stage.maxLiveBytes) : Infinity;
    const overBound = typeof stage.boundRefusal === 'function' ? stage.boundRefusal : () => 'too many files at once; nothing was selected or uploaded';
    if (rels.length > maxLive) throw uploadRefusal('browser.upload: ' + overBound(rels.length, 0));
    const abs = [], expected = [], staged = [];
    let stagedBytes = 0;
    try {
      for (const rel of rels) {
        // proven by the egress reader through THIS run's path object, then copied through its verified handle into
        // the station staging root: the browser is handed the staged copy (never the name as written, never a path
        // a later swap can redirect), and its proof (dev/ino, size, sha256 of the bytes written) rides with it so
        // it is re-proven around the hand-off and before every later browser action (review round 6)
        const got = await uploadEgress.readFor(aid, rel, ctx, RunPaths.rootOf(ctx), { stage: { dir: stageDir, maxBytes: uploadMaxBytes }, allowEmpty: true });
        if (!got || !got.ok) throw uploadRefusal('browser.upload: ' + ((got && got.error) || 'that file cannot be uploaded'));
        if (!got.staged) throw uploadRefusal('browser.upload: that file could not be staged for the browser');
        const name = P.basename(got.abs);
        const c = { dir: got.staged, name, path: got.abs, size: got.size, ino: got.ino, dev: got.dev, nlink: got.nlink, sha256: got.sha256,
          shown: got.shown || name, ref: a.ref, agentId: aid, doc: null, epoch: null };
        // the full proof (bytes re-hashed), or with { quick } the copy's identity only (the registry's sweep)
        c.verify = o => uploadEgress.verifyStaged(c.path, o && o.quick ? { size: c.size, ino: c.ino, dev: c.dev } : c);
        c.unstage = () => uploadEgress.unstage(c.dir, c.name);
        staged.push(c);
        abs.push(got.abs); expected.push({ name, size: got.size });
        stagedBytes += Number(got.size) || 0;
        if (stagedBytes > maxLiveBytes) throw uploadRefusal('browser.upload: ' + overBound(rels.length, stagedBytes));
      }
      await stage.add(staged);   // registered BEFORE the hand-off, so a concurrent action re-proves them too
    } catch (e) {   // a refused selection leaves no copy behind (add registers none of a selection it refuses)
      const held = new Set(stage.copies());
      for (const c of staged) { try { if (held.has(c)) await stage.drop([c]); else await c.unstage(); } catch (e2) { failNote('browser.upload.unstage', e2); } }
      if (e && e.code === 'EUPLOADBOUND') throw uploadRefusal('browser.upload: ' + e.message);
      throw e;
    }
    for (const c of staged) ownCopies.add(c);   // this run's own: its end releases them (releaseUploads)
    // RE-PROVE EACH STAGED COPY IS UNCHANGED immediately before the hand-off: a same-run process that found the
    // staging root and swapped a copy (a hard link, a junction, an in-place overwrite) since staging is caught here.
    // Nothing was handed yet, so no input can hold these copies: they are dropped and no input is touched (review
    // round 7 minor 2: emptying "the input at the ref" here destroyed an earlier, valid selection).
    for (const c of staged) {
      const v = await c.verify();
      if (!v.ok) {
        await stage.drop(staged);
        throw uploadRefusal('browser.upload: the file to upload changed before it was selected (' + v.error + '); nothing was selected or uploaded. Select it again; if it keeps changing, something on this computer is rewriting it');
      }
    }
    /* AN EARLIER SELECTION, BEFORE A CLICK: the gate re-proved every live copy when this tool started, but staging above
       can take a while on a big file, and the hand-off may now click a control on the page holding an earlier copy.
       This is a browser action like any other, so those copies are re-proved once more right before it. */
    if (stage.copies().some(c => !staged.includes(c))) {
      try { await stage.recheck('browser.upload', aid); }
      catch (e) { await stage.drop(staged.filter(c => stage.copies().includes(c))); throw e; }
    }
    const epoch = navEpochNow();
    for (const c of staged) c.epoch = epoch;
    let receipt;
    try { receipt = await session.upload(a.ref, abs, expected); }
    catch (e) {
      /* A FAILED HAND-OFF NEVER KEEPS ITS COPIES (review round 7 minor 1). Before the files reached the input (no
         associated input, an ambiguous or disabled one, a one-file input) nothing can hold them, and they are
         dropped. After (e.handed; or the page went away during the readback, e.effectUnknown: a form that submits
         on change had sent them by the time its new page committed) every input of that page holding them is
         emptied by the File's own path, then they are dropped. Every drop re-proves the folder before each unlink. */
      stage.settle(staged, e && e.uploadDoc && typeof e.uploadDoc === 'object' ? e.uploadDoc : null);
      if (e && (e.handed || e.effectUnknown)) await stage.cancel(staged);
      else await stage.drop(staged);
      throw e;
    }
    // the page the copies went into (CDP driver: its main document), so they live while it does (upload-stage.js)
    stage.settle(staged, receipt && receipt.doc && typeof receipt.doc === 'object' ? receipt.doc : null);
    // ...and again right after the hand-off returns. This does NOT cover the read: the browser reads the file at
    // submit, a later action, and the gate before every such action (the registry's recheck) re-proves it then.
    // The inputs holding a changed copy are emptied by the File's own path (review round 7 minor 2), never by ref.
    for (const c of staged) {
      const v = await c.verify();
      if (!v.ok) {
        const r = await stage.cancel(staged);
        throw uploadRefusal('browser.upload: the file to upload changed after it was selected (' + v.error + '); '
          + (r.emptied ? 'the selection was cancelled (its file input was emptied) and nothing was uploaded. Select it again'
            : 'nothing was uploaded, but its file input could not be emptied: do not submit that form until the file is selected again'));
      }
    }
    if (!receipt || receipt.status !== 'selected' || !Array.isArray(receipt.files)
      || receipt.files.length !== expected.length || receipt.files.some((f, i) => f.name !== expected[i].name || f.size !== expected[i].size)) {
      const r = await stage.cancel(staged);   // m1: an unproven selection keeps no copy
      throw uploadRefusal('browser.upload did not return verified file-selection evidence' + (r.emptied ? '' : ' (and its file input could not be emptied: do not submit that form)') + '; inspect the page before retrying');
    }
    const readback = Object.assign({}, receipt);
    delete readback.doc;   // host bookkeeping (a CDP session and loader id), not the page's readback
    /* HONEST: selected, the copy's lifecycle exactly as the registry runs it (upload-stage.js), and re-checked before
       each later browser action. Never "verified" bytes that can still change. */
    const keep = Math.max(1, Math.round(stage.keepMs / 60000)) + ' min';
    const life = !staged[0].doc
      ? 'This browser cannot name the page, so StarNet keeps that copy only until this reply ends (an input still holding it is then emptied) and re-checks it before each later browser action: submit the form in this reply, or select the file again later. '
      : outlivesRun()
        ? 'StarNet keeps that copy while this page stays open, at most ' + keep + ', so the form can still be submitted after this reply (by you later, or by the person), and re-checks it before each later browser action. '
          + 'When the page navigates away, its tab or the browser closes, another agent takes this browser, or ' + keep + ' pass, the copy is dropped and an input still holding it is emptied. '
        // its browser closes at the run end (upload-stage.js dropAll), and the copy with it: no later submit is promised
        : 'This run browses in its own browser, which closes when this reply ends: StarNet keeps that copy until then (at most ' + keep + ') and re-checks it before each later browser action, so submit the form in this reply; after it, that page and its file are gone. '
          + 'If the page navigates away or its tab closes first, the copy is dropped and an input still holding it is emptied. ';
    return { content: 'File selected for upload: the input was handed a checked copy of it. ' + life
      + (receipt.retained ? 'The input holds the requested ' + (receipt.files.length > 1 ? 'files' : 'file') + ' now. ' : 'The input was cleared, replaced, or no longer retains the selection after a file-selection event. ')
      // #104: how the input was found, and what the page did: never acceptance, but a silent page must not read as a working one
      + (/^position/.test(String(receipt.resolvedBy || '')) ? 'This input was found by position, not because the page opened it, so the page may not be listening on it. ' : '')
      + (receipt.clicked ? 'This control was clicked to look for the page\'s own file chooser. ' : '')
      + (pageSilent(receipt)
        ? 'THE PAGE DID NOT REACT: no page change and no network request appeared during the wait. A plain form that sends on submit looks like this too, but a photo tile or drop zone has probably ignored the selection: check with a screenshot and do not report the file as attached until you see it. ' : '')
      + fenceExternal(JSON.stringify(readback), 'file input readback from the controlled browser')
      + '\nRemote upload/server acceptance is not verified. Inspect the page\'s thumbnail/status or network response before reporting upload success. Submit the form only when the task requires it.',
      summary: 'selected ' + receipt.files.length + ' file(s)' + (pageSilent(receipt) ? '; the page did not react' : '') };
  }

  /* THE STAGED-UPLOAD GATE (review round 6 BLOCKER). Innermost wrapper, so it runs after the frozen and profile
     checks and as close to the action as it can: before every browser tool that can submit a form or let page
     script read a File (everything but the pure observers), every live staged copy of this BROWSER is re-proven
     or the action is refused; after it, a copy whose page is gone is dropped. */
  const uploadAgent = c => (c && c.agentId) || 'agent';   // the agent browser.upload files a copy under
  const withUploadNotes = (stage, out, c) => {
    const said = stage.takeNotes(uploadAgent(c));
    if (said.length && out && typeof out === 'object' && typeof out.content === 'string') out.content += '\n[StarNet, staged uploads] ' + said.join(' ');
    return out;
  };
  function wrapTools(tools) {
    for (const tool of tools) {
      if (OBSERVES.test(tool.name)) continue;
      const run = tool.run;
      tool.run = async (args, c) => {
        const stage = stageNow();
        await stage.recheck(tool.name, uploadAgent(c));
        let out;
        try { out = await run(args, c); }
        finally { if (stage.size) await stage.dropGone(); }
        return withUploadNotes(stage, out, c);
      };
    }
  }

  return { runUpload, releaseUploads, wrapTools };
}

module.exports = { makeUploadHandler };
