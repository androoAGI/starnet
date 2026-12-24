/* sidecar/checkpoint-store.js — the AMBIENT edge of the checkpoint rollback net (execution-spine Commit 1).

   The pure half (sidecar/checkpoint.js) owns the snapshot INDEX + rollback math; this file owns the actual
   content-addressed shadow store: a per-agent shadow GIT repo whose git-dir lives OUTSIDE the agent's fs jail
   (WORKSPACES/.checkpoints/<agentId>/git) with the agent's workspace (WORKSPACES/<agentId>) as its work-tree.
   `git add -A` + commit per snapshot gives content-addressing, dedup, and cheap restore for free with zero deps.
   Because the git-dir is a SIBLING of the jail (never inside WORKSPACES/<agentId>/), the agent's own fs.* and
   shell tools can neither read nor rewrite their own history.

   Every ambient dependency is INJECTED (fs, path, the git runner, the clock) so it is headless-testable with a
   real temp dir + real git + a fake clock; there is NO Date.now / Math.random / new Date() here (the snapshot id
   IS the git commit sha, content-derived, never minted), so it passes lint-determinism.js. core.autocrlf/safecrlf
   are forced off, and the shadow repo's own info/attributes turns off every conversion a .gitattributes in the work tree or
   the person's core.attributesFile asks for (pinAttributes), so an agent's files are stored and restored BYTE-EXACT (no
   line-ending mangling = no silent corruption; a row an older store wrote keeps the bytes it stored, and a rewind to one is refused where
   a conversion could have changed them: storedAsItIsRefusal). All git failures
   FAIL-OPEN (a snapshot/restore problem must never crash a run); the host decides whether a missing checkpoint should
   block a dangerous tool.

   makeCheckpointStore({ fs, pathMod, root, runGit, clock, keep?, scopeIdOf?, allowWorkTree?, maxRepoBytes?, maintenanceTimeoutMs? })
     -> { snapshot, restore, restoreDetailed, list, health, isValidId }
     runGit(args:string[], { cwd, timeoutMs? }) -> Promise<{ code:int|string, stdout, stderr }>   // resolves, never rejects
     snapshot(agentId, { runId, turn, label, workTree? }) -> Promise<{ id, created:bool, files, bytes } | null>   // null = NO restore point
     restore(agentId, snapshotId)              -> Promise<bool>   // only restores an id IN this agent's index
     restoreDetailed(agentId, snapshotId)      -> Promise<{ ok, reason?, detail?, preRestoreId?, links?, paths?, left? }>   // + the pre-restore undo id
     list(agentId)                             -> { version, snapshots }
     holds(agentId, snapshotId, abs, bytes)    -> Promise<bool>   // are exactly these bytes in it, at this path? any doubt is no
     health(agentId)                           -> null | { ok, at, since, failures, lastFailure, roots }   // did each root's LAST snapshot attempt save one?
   A stale Git lock a killed checkpoint command left is cleared at the start of the next operation (clearStaleGitLocks).

   LINKS (lane checkpoint-links, review rounds 1-6). Git for Windows walks a junction as if it were a plain folder: `add -A`
   copied the files of a folder OUTSIDE the work tree into the shadow repo, a tracked folder swapped for a junction was
   re-read through it, and `reset --hard` then deleted (or wrote) the real files behind the link (probes A-F). Every
   capture now passes ONE boundary before Git reads the tree (prepareCapture): normal snapshots, restore's pre-restore
   capture and the size-ceiling re-init. It runs a bounded walk that never follows a link (scanTree), leaves every link
   out of Git's view (the shadow repo's info/exclude), drops what the shadow index still tracks at or below a link
   (`rm --cached`), and records the links on the result and the index row (`links`, `linksTotal`, sorted, so an unchanged
   tree dedups). Over its entry, depth or time budget the capture is skipped and health says why; it never hangs. The walk
   skips an EMBEDDED REPOSITORY (Git records it as a gitlink and never reads inside: nestedRepos) by a test STRICTER than
   Git's own (looksLikeRepo: it may enter a folder Git skips, a linked worktree or a `.git` link, never the reverse), so a
   cloned repo holding a link neither costs the budget nor makes Git refuse a link path below it. Restore's own check
   counts more folders as repositories than Git does (every folder holding a `.git` of any kind that the shadow index
   tracks no path below: review 6.2). restoreDetailed refuses, before anything is touched,
   when a path it would write or delete is a link or lies below one, or when the target holds a FILE where a folder with a
   link below it now is, at any depth, inside an ignored folder, an embedded repository or a real `.git` folder too, a
   `.git` that is itself a link counted (reset empties that folder through its links: replacedFolders) ('link_in_path',
   the link named). A rewind runs no `clean`, so `reset --hard` alone changes the tree (restoreDetailed, WHAT A REWIND
   REMOVES, states it in full): it deletes or replaces only files the pre-restore capture took (each in the undo row),
   removes the folders that leaves empty, and deletes an empty folder where the target holds a file. A link, a file no
   capture took (an ignored .env), an embedded repository and a `.git` are never deleted or replaced, whatever the
   target's .gitignore says. One at a path the target does not hold stays where it is (a `.git` link, or a link inside a
   plain `.git` folder, in a folder the target lacks too, never entered: a rewind that would delete a captured file in
   that folder is refused since undo review 2, repoOnPath, so the folder stays whole, holding its `.git`). One at a
   path the target holds or at a folder above one (an ignored `logs` file where it holds logs/, whatever the shadow index
   still tracks below that name: Git's ignore rules are asked alone, undo review 6), or at or below a folder the target
   holds as a FILE, refuses the rewind before anything is touched ('link_in_path'; 'uncaptured_in_path', round 6). So
   in a folder the walk did not enter (an ignored build/) a rewind deletes only captured files the target lacks, and
   the folder once that leaves it empty; where the target holds a FILE at or above it, the whole folder, only when all
   it holds is captured files and empty folders. A reset that left a file it was to delete (held open elsewhere) is an
   incomplete rewind, never ok.
   THE PROMISE (final review 2, undo reviews 1-12): a rewind is refused before anything is touched, with no undo row, or it
   completes and its preRestoreId restores every path and byte through restoreDetailed. Where the walk's own reading of
   what Git ignores, links or nests could differ from Git's, the rewind is REFUSED rather than Git modelled more closely:
   Git itself says which folders a plain rule of the work tree prunes (scanTree's opts.ignored: a folder Git reads is
   entered), and which folders holding a `.git` its index records or tracks paths below (nestedRepos, never from a
   listing the output limit cut off); a rewind that changes a .gitignore rule beyond one plain name, or that changes any
   rule beside a .gitignore holding a negation or a NUL byte, is refused (THE RULES A REWIND CHANGES, unfollowedRules);
   so is one that would write or delete below an embedded repository, whatever folders the reset makes on the way
   (repoOnPath), add or drop a gitlink at a folder holding files and no `.git` looksLikeRepo takes for a repository (a
   vendored clone, a linked worktree, a `.git` link: gitlinkOverFiles), record a gitlink where a FILE stands, at its
   path or at a folder above it (gitlinkOverFile), go to or from a tree that records a symbolic link (one a capture
   older than this lane took: symlinkRefusal) or a component of a Windows short name's shape, go where a tree or the work tree
   spells a name apart from another in a letter outside A-Z, which Git's fold reads as two and the file system or the walk's fold as one
   (namesReadApart, foldedTwoRefusal), go where a folder the checks list reads case apart (one WSL made, or one fsutil marked: Git reads two names
   in A-Z case apart as one there, and a .gitignore only by its exact name), unless the reset deletes all it holds, each spelled as it stands at
   every component, change what a folder holds that no name there can ask (one that holds nothing, or only names without a letter A-Z), unless
   the reset empties it or writes into an empty one its undo empties as written, below a folder its undo asks, leave a folder holding only
   names without such a letter where it held one with one, or the other way round, go by a spelling of a path that is not the disk's, or go where Git
   could leave part of a folder that no name would then ask, or stop partway, or while a file it deletes or writes over is in use, a program running
   from it among them (foldedTwoRefusal's CASE APART, WHAT GIT LEAVES and IN USE, undo reviews 9-12; two such names refuse every capture before its
   `add`, a rewind's too, so none stores or stages a file at its twin's length, wherever they stand but inside an embedded repository or a `.git`
   folder: prepareCapture), go to a row an older store wrote where a conversion could have changed its bytes (storedAsItIsRefusal),
   write or delete through a link (restoreLinkConflicts), or over what
   no capture took (restoreUncapturedConflicts: what Git's ignore rules exclude asked of the rules alone, never through
   an index that still tracks paths below a FILE's name, undo review 6, so such a file is refused or taken by name);
   and every listing and count its undo will need is taken before its commit, split under the output limit as the undo
   splits it (namesBothWays), the count exactly as the undo's walk will list (scanTree's afterReset: both walks skip the
   same repositories once those are refused) and the depth as its walk and its link check count it, or the rewind is
   refused. Deferred: wall time, and what another program opens after the checks (restore's THE UNDO ROW RESTORES THROUGH
   THIS API).
   SCOPE: the local shadow-git engine only. The SSH tar engine (environment.js createCheckpointRaw) states its own scope.
   RESIDUAL (out of scope, the run-paths threat model: containment guards tool paths and accidents, a hostile same-user
   shell is out): a folder swapped for a link in the moment between the walk and Git's own read of it is still followed
   (TOCTOU). Closing that needs a checkpoint-owned manifest and a native no-follow Windows adapter: Tier 2, lane
   "checkpoint-manifest", joined with the claims gap W2-link-junction-containment. */
'use strict';
(function (root, factory) {
  const cp = typeof require === 'function' ? require('./checkpoint.js') : (root.SK && root.SK.checkpoint);
  // durable single-file replace (fsync-before-rename); the injected-fs primitive degrades to writeFileSync+rename
  // for a test/in-memory fs without fsync, so it stays deterministic + testable.
  let dw = null;
  try { dw = typeof require === 'function' ? require('./durable-write.js') : (root.SK && root.SK.durableWrite); } catch (_) {}
  const mods = typeof require === 'function' ? {
    treeScan: require('./checkpoint/tree-scan.js'),
    gitInspect: require('./checkpoint/git-inspect.js'),
    restoreGuards: require('./checkpoint/restore-guards.js')
  } : ((root.SK && root.SK.checkpointMods) || {});
  const api = factory(cp, dw && dw.writeFileDurable, mods);
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { (root.SK = root.SK || {}).checkpointStore = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function (cp, writeFileDurableInjected, mods) {
  'use strict';
  // failopen.note — the tagged SYNC swallow (per-tag count + throttled warn): a fail-open catch must never be invisible.
  const { note: failNote } = (typeof require === 'function') ? require('./failopen.js') : { note: function (tag, e) { console.warn('[failopen] ' + tag + ':', (e && e.message) || e); } };

  // fallback: if durable-write couldn't be loaded (browser bundle), do a plain atomic temp+rename.
  const writeFileDurable = typeof writeFileDurableInjected === 'function' ? writeFileDurableInjected
    : function (deps, file, data) { const f = deps.fs; const tmp = file + '.' + (typeof process !== 'undefined' ? process.pid : 'p') + '.tmp'; f.writeFileSync(tmp, data); f.renameSync(tmp, file); };

  const AID_RE = /^[A-Za-z0-9_-]{1,40}$/;            // the notebook/fs-jail agentId grammar
  const SCOPE_RE = /^[a-f0-9]{16,64}$/;               // host-derived digest of one canonical project root
  const KEEP_DEFAULT = 50;                            // snapshots retained per agent (prune oldest beyond this)
  const MAX_REPO_BYTES_DEFAULT = 500 * 1024 * 1024;   // shadow-repo size ceiling (500MB) before a gc/re-init sweep
  const MAINTENANCE_GIT_TIMEOUT_MS = 120 * 1000;      // gc + the re-init add/commit: a big repo needs more than a snapshot's 15 s
  const MAINTENANCE_BACKOFF_MS = 30 * 60 * 1000;      // a pass that leaves the repo over the ceiling pauses automatic passes this long
  const FANOUT_RE = /^[0-9a-f]{2}$/;                  // objects/<2 hex>: loose objects, immutable once named
  const PACK_TEMP_RE = /^(tmp_|\.tmp-\d+-pack)/;      // pack-objects' tmp_pack_/tmp_idx_/tmp_rev_… and repack's .tmp-<pid>-pack-* outputs
  const LOOSE_TEMP_RE = /^tmp_obj_/;                  // a loose object still being written
  /* WHAT NO SNAPSHOT TAKES (turn identity commit 12, A17 iii): the agent's uploaded files (.attachments/) are the Commander's words from a chat,
     and a delete of that chat removes them from the workspace. `git add -A` would copy them into every shadow commit (kept for 50 snapshots,
     for an idle agent for ever), so the workspace repo's info/exclude names the directory: no new snapshot carries an attachment's bytes. */
  // Nor the copies a file tool saved because no snapshot held the bytes it destroyed (save-first.js KEPT_DIR): a rewind must never take one away.
  const EXCLUDE_LINES = ['.attachments/', 'kept-originals/'];
  const SCAN_MAX_ENTRIES_DEFAULT = 250000;            // link walk: files + folders listed before a capture is skipped
  const SCAN_MAX_DEPTH_DEFAULT = 100;                 // link walk: folder nesting
  const SCAN_DEADLINE_MS_DEFAULT = 10 * 1000;         // link walk: wall time (the injected clock)
  const LINKS_RECORDED_MAX = 32;                      // links named on a result / index row (linksTotal counts all)
  const EXCLUDE_HEADER = '# StarNet checkpoints: links (junctions, symbolic links, mount points) left out of restore points,\n'
    + '# and, for a rewind\'s own capture, the folders only the restore point\'s .gitignore files exclude.\n'
    + '# Rewritten before every capture (sidecar/checkpoint-store.js prepareCapture).\n';

  function makeCheckpointStore(deps) {
    const d = deps || {};
    const fs = d.fs, pathMod = d.pathMod, root = d.root, runGit = d.runGit;
    const clock = d.clock || { now: function () { return 0; } };
    const scopeIdOf = typeof d.scopeIdOf === 'function' ? d.scopeIdOf : null;
    const allowWorkTree = typeof d.allowWorkTree === 'function' ? d.allowWorkTree : function () { return false; };
    const keep = d.keep != null ? d.keep : KEEP_DEFAULT;
    const maxRepoBytes = d.maxRepoBytes != null ? d.maxRepoBytes : MAX_REPO_BYTES_DEFAULT;
    // per-call bound for gc and the re-init add/commit (injectable so a test can kill a real gc mid-repack)
    const maintenanceTimeoutMs = d.maintenanceTimeoutMs > 0 ? d.maintenanceTimeoutMs : MAINTENANCE_GIT_TIMEOUT_MS;
    // the link walk's budget (injectable so a test can trip each bound on a small synthetic tree)
    const scanLimits = {
      maxEntries: d.scanMaxEntries > 0 ? d.scanMaxEntries : SCAN_MAX_ENTRIES_DEFAULT,
      maxDepth: d.scanMaxDepth > 0 ? d.scanMaxDepth : SCAN_MAX_DEPTH_DEFAULT,
      deadlineMs: d.scanDeadlineMs > 0 ? d.scanDeadlineMs : SCAN_DEADLINE_MS_DEFAULT
    };
    const scanClock = d.scanClock && typeof d.scanClock.now === 'function' ? d.scanClock : clock;
    if (!fs || !pathMod || !root || typeof runGit !== 'function') throw new Error('checkpoint-store: fs/pathMod/root/runGit are required');

    // All roots for one agent share index.json. Serialize whole operations, not individual Git calls,
    // so a restore, rebuild or size sweep cannot race a snapshot (or lose another root's index row).
    const pending = new Map();
    function serialized(fn) {
      return function (aid, ...args) {
        const key = String(aid || '');
        const previous = pending.get(key) || Promise.resolve();
        const result = previous.catch(function () {}).then(function () { return fn(aid, ...args); });
        const tail = result.catch(function () {});
        pending.set(key, tail);
        tail.then(function () { if (pending.get(key) === tail) pending.delete(key); });
        return result;
      };
    }

    const defaultWorkTreeFor = (aid) => pathMod.join(root, aid);
    const scopeBaseFor = (aid, scopeId) => scopeId
      ? pathMod.join(root, '.checkpoints', aid, 'roots', scopeId)
      : pathMod.join(root, '.checkpoints', aid);
    const gitDirFor = (aid, scope) => pathMod.join(scopeBaseFor(aid, scope && scope.id), 'git');
    const workTreeFor = (aid, scope) => (scope && scope.workTree) || defaultWorkTreeFor(aid);
    const indexFileFor = (aid) => pathMod.join(root, '.checkpoints', aid, 'index.json');
    const scopeFileFor = (aid, scopeId) => pathMod.join(scopeBaseFor(aid, scopeId), 'scope.json');

    function samePath(a, b) {
      let x = pathMod.resolve(String(a || '')), y = pathMod.resolve(String(b || ''));
      if (pathMod.sep === '\\') { x = x.toLowerCase(); y = y.toLowerCase(); }
      return x === y;
    }
    function canonicalWorkTree(p) {
      let out = pathMod.resolve(String(p || ''));
      try { if (typeof fs.realpathSync === 'function') out = fs.realpathSync(out); } catch (_) {}
      return out;
    }
    function externalScope(aid, requested, authorized) {
      if (!requested) return { id: '', workTree: defaultWorkTreeFor(aid), prefix: '' };
      const workTree = canonicalWorkTree(requested);
      if (samePath(workTree, defaultWorkTreeFor(aid))) return { id: '', workTree: defaultWorkTreeFor(aid), prefix: '' };
      if (!scopeIdOf || (authorized !== true && allowWorkTree(workTree, aid) !== true)) return null;
      const id = String(scopeIdOf(workTree) || '').toLowerCase();
      if (!SCOPE_RE.test(id)) return null;
      return { id: id, workTree: workTree, prefix: id + ':' };
    }
    function readScopeSaved(aid, scopeId) {
      if (!scopeId) return { id: '', workTree: defaultWorkTreeFor(aid), prefix: '' };
      if (!SCOPE_RE.test(String(scopeId || ''))) return null;
      try {
        const saved = JSON.parse(fs.readFileSync(scopeFileFor(aid, scopeId), 'utf8'));
        if (!saved || saved.scopeId !== scopeId || !saved.workTree) return null;
        const workTree = canonicalWorkTree(saved.workTree);
        if (!samePath(workTree, saved.workTree)) return null;
        return { id: scopeId, workTree: workTree, prefix: scopeId + ':' };
      } catch (_) { return null; }
    }
    function readScope(aid, scopeId) {
      const scope = readScopeSaved(aid, scopeId);
      return scope && allowWorkTree(scope.workTree, aid) === true ? scope : null;
    }
    function saveScope(aid, scope) {
      if (!scope || !scope.id) return true;
      const file = scopeFileFor(aid, scope.id);
      try {
        const prior = readScopeSaved(aid, scope.id);
        if (prior) return samePath(prior.workTree, scope.workTree);
        fs.mkdirSync(pathMod.dirname(file), { recursive: true });
        writeFileDurable({ fs: fs, path: pathMod }, file, JSON.stringify({ version: 1, scopeId: scope.id, workTree: scope.workTree }));
        return true;
      } catch (_) { return false; }
    }

    /* pinnedConfig — what the person's own Git config must not change in a shadow repo's calls: byte-exact (core.autocrlf,
       core.safecrlf; the rest of what converts is the shadow repo's info/attributes: pinAttributes), identity-stable commits, no
       background Git, and (undo review 7) the settings found to let a global config reach the person's files or hide them:
       submodule.recurse (with submodule.active, reset --hard ran in an embedded repository: its uncommitted edit gone, its
       .git moved into the shadow repo), core.ignoreStat and core.fsmonitor (a capture that does not look at a tracked file:
       the reset wrote the target over an edit no row held, ok:true) and core.hooksPath, a folder nothing ever makes (the person's
       hooks ran on the shadow repo's index and refs, one of them writing in the work tree); and (undo review 8) each hook the person's config
       names, which core.hooksPath does not reach, switched off by name (readPersonalConfig). */
    const personalConfig = new Map();                   // git-dir -> { off: ['-c', 'hook.<name>.enabled=false', ...], attributesFile: bool }: readPersonalConfig
    const pinnedConfig = (gitDir) => ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false',
      '-c', 'submodule.recurse=false', '-c', 'core.ignoreStat=false', '-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=' + pathMod.join(gitDir, 'no-hooks'),
      '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'gc.autoDetach=false',
      '-c', 'user.email=starnet@local', '-c', 'user.name=starnet'].concat((personalConfig.get(gitDir) || { off: [] }).off);
    // the leading git args that pin the shadow git-dir + work-tree, then pinnedConfig
    function base(aid, scope) {
      return ['--git-dir', gitDirFor(aid, scope), '--work-tree', workTreeFor(aid, scope)].concat(pinnedConfig(gitDirFor(aid, scope)));
    }
    // timeoutMs (optional): a per-call bound for the slow maintenance commands; a snapshot's own calls keep the runner default.
    const git = (aid, scope, args, timeoutMs) => runGit(base(aid, scope).concat(args),
      timeoutMs ? { cwd: workTreeFor(aid, scope), timeoutMs: timeoutMs } : { cwd: workTreeFor(aid, scope) });

    // read the index file into a tagged result so the caller can distinguish a genuinely-empty index (no
    // snapshots recorded) from a torn/corrupt one that should trigger a git-log rebuild.
    //   { status:'ok', index }   — parsed to a non-empty index
    //   { status:'empty' }       — parsed but zero snapshots (or a legitimately empty index)
    //   { status:'corrupt' }     — file present but unparseable / absent
    function readIndexRaw(aid) {
      let raw;
      try { raw = fs.readFileSync(indexFileFor(aid), 'utf8'); }
      catch (e) {
        // ENOENT alone means "no index" (recovery/rebuild allowed). Any OTHER errno is a TRANSIENT read
        // failure (AV/backup software holding the file, fd exhaustion) — the durable-store law: conflating
        // it with absent let the LOSSY git rebuild (runId/turn are not recoverable from git) overwrite a
        // perfectly good index the moment one read hiccuped, permanently killing rollback-by-run.
        return { status: (e && e.code === 'ENOENT') ? 'corrupt' : 'unreadable' };
      }
      if (raw == null || String(raw).length === 0) return { status: 'corrupt' };   // torn write
      let obj; try { obj = JSON.parse(raw); } catch (e) { return { status: 'corrupt' }; }
      const idx = cp.loadIndex(obj);
      return idx.snapshots.length ? { status: 'ok', index: idx } : { status: 'empty', index: idx };
    }
    // SYNC load: main index file, else its <file>.bak last-known-good, else empty. Never rebuilds (git is async).
    // Callers that CAN await use loadIndexResilient below to rebuild from the commit history when both are gone.
    function loadIndex(aid) {
      const m = readIndexRaw(aid);
      if (m.status === 'ok' || m.status === 'empty') return m.index;
      // main torn/corrupt/absent -> try the .bak snapshot.
      try {
        const braw = fs.readFileSync(indexFileFor(aid) + '.bak', 'utf8');
        if (braw && String(braw).length) { const b = cp.loadIndex(JSON.parse(braw)); if (b.snapshots.length) return b; }
      } catch (_) {}
      return cp.toIndex([]);                           // missing/corrupt + no .bak -> empty (fail-closed)
    }
    function saveIndex(aid, index) {                  // atomic + durable temp+rename with a .bak snapshot; throws on failure (the caller fail-opens)
      const f = indexFileFor(aid);
      fs.mkdirSync(pathMod.dirname(f), { recursive: true });
      // snapshot the current clean index to <file>.bak (durably) before overwriting, so a torn replace of the
      // index can be recovered from the prior committed copy. Best-effort — a .bak failure never blocks the save.
      try {
        const cur = fs.readFileSync(f, 'utf8');
        if (cur && String(cur).length) { try { JSON.parse(cur); writeFileDurable({ fs: fs, path: pathMod }, f + '.bak', cur); } catch (_) {} }
      } catch (_) {}
      writeFileDurable({ fs: fs, path: pathMod }, f, JSON.stringify(cp.toIndex(index.snapshots)));
    }

    /* ensureExclude(scope, gitDir) - the workspace repo (the agent's own folder: scope.id '') ignores EXCLUDE_LINES. A project root is the
       Commander's own folder and is left as it is. Written at init and again on the first open of an older repo (idempotent). -> true when it
       had to add a line (the repo may then still TRACK files from before: the caller untracks them). */
    function ensureExclude(scope, gitDir) {
      if (scope && scope.id) return false;
      const file = pathMod.join(gitDir, 'info', 'exclude');
      let cur = '';
      try { cur = fs.readFileSync(file, 'utf8'); } catch (e) { if (!e || e.code !== 'ENOENT') failNote('checkpoint.exclude.read', e); }
      const have = new Set(cur.split(/\r?\n/).map(function (l) { return l.trim(); }));
      const add = EXCLUDE_LINES.filter(function (l) { return !have.has(l); });
      if (!add.length) return false;
      fs.mkdirSync(pathMod.dirname(file), { recursive: true });
      fs.writeFileSync(file, cur + (cur && !/\n$/.test(cur) ? '\n' : '') + add.join('\n') + '\n');
      return true;
    }

    // does this agent have a real shadow git repo on disk? (its commits are the ground truth for a rebuild.)
    function repoExists(aid, scope) {
      try { return fs.existsSync(pathMod.join(gitDirFor(aid, scope), 'HEAD')); } catch (_) { return false; }
    }
    function recordedScopes(aid) {
      const scopes = [{ id: '', workTree: defaultWorkTreeFor(aid), prefix: '' }];
      let names = [];
      try { names = fs.readdirSync(pathMod.join(root, '.checkpoints', aid, 'roots')); } catch (_) {}
      for (const name of names) {
        // Rebuilding the index reads only the station-owned shadow git + scope metadata. Keep revoked roots in
        // the list as unavailable restore points; do not erase their recoverable history just because authority
        // is currently absent. Actual restore still re-checks readScope() and fails closed.
        const scope = readScopeSaved(aid, String(name));
        if (scope) scopes.push(scope);
      }
      return scopes;
    }
    /* rebuildIndexFromGit — the shadow git COMMITS are the truth; the index.json is just a cache of them. When
       the index is empty/corrupt but the repo has commits, reconstruct the index by walking `git log`. The
       commit subject is what snapshot() wrote as `label`; runId/turn aren't recoverable from git, so they come
       back empty/0 (rollback-by-run degrades, but per-id restore + the list view are fully restored). Oldest-
       first so lineage (parentId defaults to the prior snapshot) threads correctly through cp.record. */
    async function rebuildIndexFromGit(aid) {
      const rows = [];
      for (const scope of recordedScopes(aid)) {
        if (!repoExists(aid, scope)) continue;
        // %H = full sha, %ct = committer unix seconds, %s = subject. Cross-root rows are sorted by timestamp
        // below, while parentId remains scoped to the prior commit in this exact root.
        const r = await git(aid, scope, ['log', '--reverse', '--format=%H%x09%ct%x09%s']);
        if (!r || r.code !== 0 || !r.stdout) continue;
        for (const line of r.stdout.split('\n')) rows.push({ line: line, scope: scope });
      }
      if (!rows.length) return cp.toIndex([]);
      const parsed = [];
      for (const row of rows) {
        const line = row.line;
        if (!line.trim()) continue;
        const tab1 = line.indexOf('\t'); if (tab1 < 0) continue;
        const tab2 = line.indexOf('\t', tab1 + 1);
        const sha = line.slice(0, tab1).trim();
        const ctSec = Number(line.slice(tab1 + 1, tab2 < 0 ? undefined : tab2).trim());
        const label = tab2 < 0 ? '' : line.slice(tab2 + 1);
        if (!cp.isValidId(sha)) continue;
        parsed.push({ sha: sha, ts: isFinite(ctSec) ? ctSec * 1000 : clock.now(), label: label, scope: row.scope });
      }
      parsed.sort(function (a, b) { return a.ts - b.ts; });
      let index = cp.toIndex([]);
      const heads = {};
      for (const row of parsed) {
        const fullId = row.scope.prefix + row.sha;
        try {
          index = cp.record(index, {
            id: fullId, runId: '', turn: 0, label: row.label, files: 0, bytes: 0,
            parentId: heads[row.scope.id] || null, scopeId: row.scope.id,
            workTree: row.scope.id ? row.scope.workTree : '', gitCommit: row.sha
          }, { now: row.ts, keep: keep });
          heads[row.scope.id] = fullId;
        } catch (_) { /* skip a record git surfaced that cp rejects */ }
      }
      return index;
    }
    /* loadIndexResilient — the ASYNC load: the sync index/.bak first, and if BOTH are gone/empty while the
       shadow repo still holds commits, rebuild the index from git and RE-PERSIST it so subsequent sync reads
       are fast again. Used by every await-capable caller (snapshot/restore/the list route). */
    async function loadIndexResilient(aid) {
      const m = readIndexRaw(aid);
      if (m.status === 'ok') return m.index;
      // TRANSIENT read failure: serve .bak/empty for THIS pass and never rebuild — the rebuild's
      // re-persist would overwrite the (still intact) index with the lossy git reconstruction.
      if (m.status === 'unreadable') return loadIndex(aid);
      // main empty/corrupt -> try .bak (sync), then git rebuild.
      const viaBak = loadIndex(aid);                   // consults main + .bak
      if (viaBak.snapshots.length) return viaBak;
      const rebuilt = await rebuildIndexFromGit(aid);
      if (rebuilt.snapshots.length) {
        try { saveIndex(aid, rebuilt); } catch (e) { failNote('checkpoint.index.persist', e); }
        try { console.warn('[checkpoint] rebuilt index for ' + aid + ' from ' + rebuilt.snapshots.length + ' shadow-git commits (index.json was empty/corrupt)'); } catch (_) {}
        return rebuilt;
      }
      return m.status === 'empty' ? m.index : cp.toIndex([]);
    }

    /* measure — best-effort size of the snapshot (cosmetic, for the event): tracked file count + summed bytes of the
       commit just recorded. Git answers both from the commit's tree in ONE child process (`ls-tree -r`, blob sizes from
       the object headers). It used to `ls-files` and then fs.statSync every tracked file one at a time on the sidecar's
       only thread — ~130 µs per stat on Windows, 0.9-2 s of frozen streams per snapshot on a mid-size project (perf
       review #9, the same stall repoBytes already left behind in #107). core.autocrlf is off and the shadow repo has
       no filters, so a blob's size IS the file's byte size at commit time. `--format` needs Git 2.36+; an older Git
       falls back to `-l` (same numbers, longer lines). A gitlink has no blob size and counts 0 bytes. */
    function sumTreeSizes(stdout, long) {
      let files = 0, bytes = 0;
      for (const entry of String(stdout || '').split('\0')) {
        if (!entry) continue;
        files++;
        const meta = long ? entry.slice(0, Math.max(0, entry.indexOf('\t'))) : entry;
        const size = Number(meta.trim().split(/\s+/).pop());
        if (isFinite(size) && size > 0) bytes += size;
      }
      return { files: files, bytes: bytes };
    }
    async function measure(aid, scope, commit) {
      const rev = cp.isValidId(commit) ? commit : 'HEAD';
      try {
        const r = await git(aid, scope, ['ls-tree', '-r', '-z', '--format=%(objectsize)', rev]);
        if (r.code === 0) return sumTreeSizes(r.stdout, false);
        const l = await git(aid, scope, ['ls-tree', '-r', '-z', '-l', rev]);
        if (l.code === 0) return sumTreeSizes(l.stdout, true);
        return { files: 0, bytes: 0 };
      } catch (e) { return { files: 0, bytes: 0 }; }
    }

    /* repoBytes — the shadow repo's on-disk size, measured ASYNC and incrementally (#107 residual). The old walk was
       synchronous and stat-ed every file on every snapshot; with gc.auto=0 loose objects are only packed past the
       ceiling, so it was an event-loop stall that grew with history. Loose objects (objects/<2 hex>/) are immutable
       once named: git writes a temp file and renames it into place, and a temp file a killed command left never grows
       again, because no checkpoint Git runs while this measures (it runs under the per-agent lock). So a fan-out
       directory whose file NAMES are unchanged since the last measure keeps its byte total without one stat per
       object. Everything else (packs, index, refs, the append-only reflogs, commit-graph) is small and is always
       re-statted. Best effort: an entry that vanished or cannot be read counts 0, and its directory is not memoized. */
    const fsp = fs.promises || null;
    const looseDirBytes = new Map();   // fan-out dir path -> { sig, bytes }
    function nameSignature(names) {    // order-independent: count + sum of FNV-1a hashes of the names
      let sum = 0;
      for (const n of names) {
        let h = 2166136261;
        for (let i = 0; i < n.length; i++) { h ^= n.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
        sum = (sum + h) >>> 0;
      }
      return names.length + ':' + sum;
    }
    async function listDir(dir) { return fsp ? fsp.readdir(dir, { withFileTypes: true }) : fs.readdirSync(dir, { withFileTypes: true }); }
    async function fileSize(file) { return (fsp ? await fsp.stat(file) : fs.statSync(file)).size; }
    async function walkBytes(dir, objectsDir, looseDir) {
      let entries;
      try { entries = await listDir(dir); }
      catch (e) { looseDirBytes.delete(dir); return 0; }
      const files = [];
      let total = 0;
      for (const ent of entries) {
        if (!ent.isDirectory()) { files.push(ent.name); continue; }
        const sub = await walkBytes(pathMod.join(dir, ent.name), objectsDir, dir === objectsDir && FANOUT_RE.test(ent.name));
        total += sub;
      }
      const sig = looseDir ? nameSignature(files) : '';
      const memo = looseDir ? looseDirBytes.get(dir) : null;
      if (memo && memo.sig === sig) return total + memo.bytes;
      let bytes = 0, unreadable = 0;
      // concurrent stats: read each size first, THEN add (`bytes += await …` would read bytes before the await
      // and every concurrent callback would overwrite the others' sums)
      await Promise.all(files.map(async function (name) {
        let size = 0;
        try { size = await fileSize(pathMod.join(dir, name)); } catch (e) { unreadable++; }
        bytes += size;
      }));
      if (looseDir) {
        if (unreadable) looseDirBytes.delete(dir);
        else looseDirBytes.set(dir, { sig: sig, bytes: bytes });
      }
      return total + bytes;
    }
    const repoBytes = (gitDir) => walkBytes(gitDir, pathMod.join(gitDir, 'objects'), false);

    /* sweepGitTemporaries — remove what a killed or failed git leaves in the object store: pack-objects' tmp_pack_*,
       tmp_idx_* (and its other tmp_* outputs), repack's renamed .tmp-<pid>-pack-* files, and tmp_obj_* loose-object
       temps. It runs right after a gc attempt, inside the per-agent serialized() lock: every checkpoint Git command
       for this agent runs under that lock, gc.auto=0 / maintenance.auto=false start no background git, and a timeout
       or abort kills the whole process tree before the runner resolves, so no live git can own one of these names.
       A gc killed at its bound prunes nothing, which is how #107 piled a tmp_pack up every turn; a successful gc
       prunes tmp_* itself but never another process's .tmp-<pid>-pack-* (checked on git 2.54). Only those temp names
       are touched: pack-*.pack/.idx/.keep, loose objects, refs and the index never match. Best effort: a file that
       cannot be removed (EBUSY from AV/backup) is skipped and noted. */
    async function sweepGitTemporaries(gitDir) {
      const objectsDir = pathMod.join(gitDir, 'objects'), packDir = pathMod.join(objectsDir, 'pack');
      const listed = async function (dir) { try { return await listDir(dir); } catch (e) { return []; } };
      const victims = [];
      for (const ent of await listed(packDir)) if (ent.isFile() && PACK_TEMP_RE.test(ent.name)) victims.push(pathMod.join(packDir, ent.name));
      for (const ent of await listed(objectsDir)) {
        if (ent.isFile() && LOOSE_TEMP_RE.test(ent.name)) victims.push(pathMod.join(objectsDir, ent.name));
        else if (ent.isDirectory() && FANOUT_RE.test(ent.name)) {
          const sub = pathMod.join(objectsDir, ent.name);
          for (const f of await listed(sub)) if (f.isFile() && LOOSE_TEMP_RE.test(f.name)) victims.push(pathMod.join(sub, f.name));
        }
      }
      let removed = 0, skipped = 0;
      for (const file of victims) {
        try { if (fsp) await fsp.unlink(file); else fs.unlinkSync(file); removed++; }
        catch (e) { if (!(e && e.code === 'ENOENT')) { skipped++; failNote('checkpoint.gc.leftover', e); } }
      }
      return { removed: removed, skipped: skipped };
    }

    /* clearStaleGitLocks — remove the lock files a killed checkpoint Git command leaves in THIS store's shadow repo.
       A snapshot's `git add -A` killed at its bound (the first snapshot of a big workspace) leaves index.lock; Git
       then refuses every later add for that agent ("Unable to create index.lock: File exists"), so every later
       snapshot returned null and the undo net stayed silently dead until an over-ceiling re-init replaced the repo.
       A killed commit/reset leaves HEAD.lock, ORIG_HEAD.lock or refs/heads/<branch>.lock the same way; a killed gc
       leaves packed-refs.lock, the commit-graph locks, gc.pid, and (killed in its `reflog expire` step) logs/HEAD.lock or
       logs/refs/heads/<branch>.lock, which made every later gc fail until a re-init replaced the repo.
       Safe because it runs at the start of an operation INSIDE the per-agent serialized() section: every checkpoint
       Git command for this agent runs under that lock, gc.auto=0 / maintenance.auto=false start no background Git,
       a timed-out or aborted command's whole process tree is dead before the runner resolves, and one sidecar owns
       a WORKSPACES dir (a crashed predecessor's ledgered Git children are killed by the boot orphan sweep). So no
       live Git can own one of these files. Only the shadow git-dir under <root>/.checkpoints is ever looked at:
       the work tree may be the user's own project with its own .git, and that repo is never touched. Only FILES
       are removed (never a directory, never anything recursive), and only lock names and gc.pid. Noted once per
       sweep; a lock that cannot be removed (EBUSY from AV/backup) is skipped and noted, and the Git command after
       it then fails into health() instead of being reported as a restore point. */
    const LOCK_FILE_RE = /\.lock$/;
    function insideShadowStore(gitDir) {
      let dir = pathMod.resolve(String(gitDir || '')), store = pathMod.resolve(pathMod.join(root, '.checkpoints'));
      if (pathMod.sep === '\\') { dir = dir.toLowerCase(); store = store.toLowerCase(); }
      return dir.indexOf(store + pathMod.sep) === 0;
    }
    async function clearStaleGitLocks(aid, gitDir) {
      if (!insideShadowStore(gitDir)) return { removed: 0, skipped: 0 };
      const listed = async function (dir) { try { return await listDir(dir); } catch (e) { return []; } };
      const victims = [];
      const take = function (dir, ent, alsoGcPid) {
        if (ent.isFile() && (LOCK_FILE_RE.test(ent.name) || (alsoGcPid && ent.name === 'gc.pid'))) victims.push(pathMod.join(dir, ent.name));
      };
      const walk = async function (dir, depth) {   // refs/** and objects/info/**: small trees, bounded depth
        for (const ent of await listed(dir)) {
          if (ent.isDirectory()) { if (depth < 6) await walk(pathMod.join(dir, ent.name), depth + 1); }
          else take(dir, ent, false);
        }
      };
      for (const ent of await listed(gitDir)) take(gitDir, ent, true);   // index/HEAD/ORIG_HEAD/config/packed-refs.lock, gc.pid
      await walk(pathMod.join(gitDir, 'refs'), 0);                          // refs/heads/<branch>.lock
      await walk(pathMod.join(gitDir, 'logs'), 0);                          // logs/HEAD.lock, logs/refs/heads/<branch>.lock (a gc killed in reflog expire)
      await walk(pathMod.join(gitDir, 'objects', 'info'), 0);               // commit-graph.lock, commit-graphs/commit-graph-chain.lock
      const packDir = pathMod.join(gitDir, 'objects', 'pack');
      for (const ent of await listed(packDir)) take(packDir, ent, false);   // multi-pack-index.lock
      const removed = [];
      let skipped = 0;
      for (const file of victims) {
        try { if (fsp) await fsp.unlink(file); else fs.unlinkSync(file); removed.push(pathMod.relative(gitDir, file)); }
        catch (e) { if (!(e && e.code === 'ENOENT')) { skipped++; failNote('checkpoint.staleLock.remove', e); } }
      }
      if (removed.length) failNote('checkpoint.staleLock', new Error('removed ' + removed.length + ' stale Git lock file(s) an interrupted checkpoint command left in ' + aid + '\'s shadow repo: ' + removed.join(', ')));
      return { removed: removed.length, skipped: skipped };
    }

    /* HEALTH — whether the LAST snapshot attempt of each of this agent's ROOTS actually produced a restore point.
       snapshot() is fail-open (null, and the run goes on), so without this a dead net looked exactly like a working
       one: the RESTORE lane kept saying a point is saved before every command while none was. Kept per root because
       every root has its own shadow repo: a project root whose `add` fails every turn (an IDE holding one of its
       files) must not read as saving because the agent's own workspace saved a point in the same run. In memory, per
       process: null until the first attempt (unknown is never reported as ok).
         health(agentId) -> null | { ok, at, since, failures, lastFailure: { at, reason, kind, workTree, scopeId } | null,
                                     roots: [{ kind, workTree, scopeId, ok, at, since, failures, lastFailure: { at, reason } | null }] }
       ok = every root's latest attempt saved; since = the earliest start of a current failing streak (null while ok);
       failures = failed attempts since boot, all roots; lastFailure = the newest failure of a root that is failing now
       (while ok: the newest one on record). kind is 'workspace' (workTree '') or 'project' (workTree = its canonical
       root, the path its restore rows already show; scopeId '' when the root was never authorized). */
    const MAX_HEALTH_ROOTS = 32;   // per agent; only roots whose latest attempt SAVED are ever evicted (an alarm is never dropped)
    const healthByAgent = new Map();   // aid -> Map(rootKey -> record), least recently attempted first
    function healthRootFor(aid, scope, requested) {
      if (scope && !scope.id) return { key: '', kind: 'workspace', workTree: '', scopeId: '' };
      const workTree = scope ? scope.workTree : canonicalWorkTree(requested);
      const key = pathMod.sep === '\\' ? String(workTree).toLowerCase() : String(workTree);
      return { key: 'project\0' + key, kind: 'project', workTree: workTree, scopeId: scope ? scope.id : '' };
    }
    function recordHealth(aid, root, ok, reason) {
      let roots = healthByAgent.get(aid);
      if (!roots) { roots = new Map(); healthByAgent.set(aid, roots); }
      const prev = roots.get(root.key) || { ok: null, failures: 0, since: null, lastFailure: null };
      const at = clock.now();
      const rec = ok ? { ok: true, at: at, since: null, failures: prev.failures, lastFailure: prev.lastFailure }
        : { ok: false, at: at, since: prev.ok === false && prev.since != null ? prev.since : at,
          failures: prev.failures + 1, lastFailure: { at: at, reason: String(reason || 'the restore point could not be saved') } };
      rec.kind = root.kind; rec.workTree = root.workTree; rec.scopeId = root.scopeId;
      roots.delete(root.key); roots.set(root.key, rec);
      for (const [key, r] of roots) { if (roots.size <= MAX_HEALTH_ROOTS) break; if (r.ok === true) roots.delete(key); }
    }
    function health(agentId) {
      if (!AID_RE.test(String(agentId || ''))) return null;
      const roots = healthByAgent.get(String(agentId));
      if (!roots || !roots.size) return null;
      const all = Array.from(roots.values());
      const failing = all.filter(function (r) { return r.ok === false; });
      let lead = null, since = null, at = null, failures = 0;
      for (const r of (failing.length ? failing : all)) if (r.lastFailure && (!lead || r.lastFailure.at >= lead.lastFailure.at)) lead = r;
      for (const r of all) {
        failures += r.failures;
        if (at == null || r.at > at) at = r.at;
        if (r.ok === false && (since == null || r.since < since)) since = r.since;
      }
      const order = function (a, b) { return a.kind === b.kind ? (a.workTree < b.workTree ? -1 : a.workTree > b.workTree ? 1 : 0) : (a.kind === 'workspace' ? -1 : 1); };
      return { ok: !failing.length, at: at, since: since, failures: failures,
        lastFailure: lead ? { at: lead.lastFailure.at, reason: lead.lastFailure.reason, kind: lead.kind, workTree: lead.workTree, scopeId: lead.scopeId } : null,
        roots: all.slice().sort(order).map(function (r) {
          return { kind: r.kind, workTree: r.workTree, scopeId: r.scopeId, ok: r.ok, at: r.at, since: r.since, failures: r.failures,
            lastFailure: r.lastFailure ? { at: r.lastFailure.at, reason: r.lastFailure.reason } : null };
        }) };
    }
    // one short, path-free sentence for a failed Git step: the station's own directories never reach the UI.
    function gitFailure(step, r, aid, scope) {
      if (r && r.timedOut) return 'Git ' + step + ' timed out';
      if (r && r.aborted) return 'Git ' + step + ' was stopped';
      // Git's own error first: `add -A` in a workspace holding a cloned repo prints "warning: adding embedded git
      // repository" before the real fatal:/error: line. Then the first line that is not a hint or warning, then any line.
      const lines = String((r && r.stderr) || '').split(/\r?\n/).map(function (s) { return s.trim(); }).filter(Boolean);
      let line = lines.filter(function (s) { return /^(fatal|error):/i.test(s); })[0]
        || lines.filter(function (s) { return !/^(hint|warning):/i.test(s); })[0] || lines[0] || '';
      const hide = function (text, dir, label) {
        const parts = pathMod.resolve(String(dir || '')).split(/[\\/]+/).filter(Boolean)
          .map(function (p) { return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); });
        return parts.length ? text.replace(new RegExp(parts.join('[\\\\/]+'), 'gi'), label) : text;
      };
      line = hide(hide(hide(line, gitDirFor(aid, scope), '<checkpoint repo>'), workTreeFor(aid, scope), '<workspace>'), root, '<station>')
        .replace(/^(fatal|error):\s*/i, '');
      const head = 'Git ' + step + ' failed' + (r && typeof r.code === 'number' ? ' (exit ' + r.code + ')' : '');
      return (line ? head + ': ' + line : head).slice(0, 240);
    }

    /* ---- THE LINK BOUNDARY (the header's LINKS) ---- */
    const winPaths = pathMod.sep === '\\';
    // Windows and macOS match names case-insensitively: a tracked `Sub/f` is read through an on-disk `sub` link
    const foldCase = winPaths || (typeof process !== 'undefined' && process.platform === 'darwin');
    const lstatAsync = (p) => (fsp ? fsp.lstat(p) : Promise.resolve().then(function () { return fs.lstatSync(p); }));
    const statAsync = (p) => (fsp ? fsp.stat(p) : Promise.resolve().then(function () { return fs.statSync(p); }));
    const readText = (p) => (fsp ? fsp.readFile(p, 'utf8') : Promise.resolve().then(function () { return fs.readFileSync(p, 'utf8'); }));
    /* THE FOLD. foldName is a name as the lookups below read it: toLowerCase, sigma in one form (toLowerCase writes capital sigma as
       final sigma at a name's end and small sigma elsewhere, and NTFS reads capital and small sigma as one wherever they stand: undo
       review 8). It reads as one each of the 973 pairs NTFS read as one on this volume (every letter with a case, BMP and supplementary, 2026-11-02),
       each in every position of a name, and more: 217 BMP pairs NTFS keeps apart (the Kelvin sign and k, the Angstrom sign and a-ring, final and small
       sigma). Those more cannot mislead a rewind, which refuses them (namesReadApart, foldedTwoRefusal); macOS's normalization is asked of the
       file system instead (scanTree's spelledApart). gitFold is what Git's own fold (core.ignorecase, pathspec icase) reads as one: A-Z alone. */
    const foldName = (p) => String(p).toLowerCase().replace(/\u03c2/g, '\u03c3');
    const foldPath = (p) => (foldCase ? foldName(p) : String(p));
    const byText = (x, y) => (x < y ? -1 : x > y ? 1 : 0);
    const ancestorsOf = function (rel) {                // 'a/b/c' -> ['a', 'a/b']
      const out = [], s = String(rel);
      for (let i = s.indexOf('/'); i >= 0; i = s.indexOf('/', i + 1)) out.push(s.slice(0, i));
      return out;
    };
    const atOrBelow = function (rel, dirFolded) { const f = foldPath(rel); return f === dirFolded || f.indexOf(dirFolded + '/') === 0; };
    // is the folded path k, or a folder above it, in this set of folded paths?
    const atOrBelowAny = function (k, set) {
      if (!set.size) return false;
      if (set.has(k)) return true;
      for (let i = k.indexOf('/'); i >= 0; i = k.indexOf('/', i + 1)) if (set.has(k.slice(0, i))) return true;
      return false;
    };
    const gitFold = (p) => String(p).replace(/[A-Z]+/g, function (m) { return m.toLowerCase(); });
    const holdsNonAscii = (p) => /[^\x00-\x7f]/.test(String(p));
    // a name foldName reads as all ASCII though it is not: only the Kelvin sign in all of Unicode. No list of the names outside A-Z holds its twin, the
    // same name in a plain k, so no check that reads such lists can tell them apart (namesReadApart, foldedTwoRefusal)
    const readsAsAscii = (name) => holdsNonAscii(name) && !holdsNonAscii(foldName(name));
    // a path with a byte outside printable ASCII in any component (wildmatch reads bytes), and one with a tilde and a digit: as
    // glob pathspecs, so Git lists such names alone, whatever the size of the tree (namesReadApart)
    const UNFOLDED_SPECS = [':(glob)**/*[! -~]*', ':(glob)**/*[! -~]*/**'];
    const SHORT_SPECS = [':(glob)**/*~[0-9]*', ':(glob)**/*~[0-9]*/**'];
    // one path component of the shape of a name Windows generates for a long one: up to 8 characters ending in ~ and digits,
    // then at most a 3-character extension, in any case (NTFS finds it in any case too)
    const SHORT_NAME_RE = /^(?=[^.]{2,8}(?:\.|$))[^.]*~[0-9]+(?:\.[^.]{1,3})?$/;
    const { scanTree, ruleLines, plainRule } = mods.treeScan.createTreeScanner({
      fs: fs, fsp: fsp, pathMod: pathMod, failNote: failNote, listDir: listDir, lstatAsync: lstatAsync,
      statAsync: statAsync, readText: readText, scanLimits: scanLimits, scanClock: scanClock,
      winPaths: winPaths, foldCase: foldCase, foldName: foldName, foldPath: foldPath, byText: byText,
      ancestorsOf: ancestorsOf, atOrBelow: atOrBelow, atOrBelowAny: atOrBelowAny, gitFold: gitFold,
      holdsNonAscii: holdsNonAscii, readsAsAscii: readsAsAscii, SHORT_NAME_RE: SHORT_NAME_RE
    });
    const { IGNORE_FILES, gitQuoted, literalSpec, listUnder, oddNames, gitlinksAtOrBelow, gitWithPathspecs,
      exactEntries, namesIn, namesBothWays, nulNames, treeUnder, emptyTreeLike, looksLikeRepo, nestedRepos,
      targetIgnoreRules, ignoreFiles, unfollowedRules, gitlinksAbove, checkIgnored, ignoreAsked } = mods.gitInspect.createGitInspector({
      fs: fs, pathMod: pathMod, cp: cp, failNote: failNote, lstatAsync: lstatAsync, readText: readText,
      foldCase: foldCase, foldPath: foldPath, ancestorsOf: ancestorsOf, atOrBelow: atOrBelow,
      atOrBelowAny: atOrBelowAny, holdsNonAscii: holdsNonAscii, UNFOLDED_SPECS: UNFOLDED_SPECS,
      ruleLines: ruleLines, plainRule: plainRule,
      writePathspec: function (file, data) { fs.writeFileSync(file, data); }
    });
    const { replacedFolders, repoOnPath, repoRefusal, gitlinkOverFiles, gitlinkRefusal,
      gitlinkOverFile, gitlinkFileRefusal, targetKinds, recordsGitlinkUnder, linkRecords,
      symlinkRefusal, namesReadApart, twinsRefusal, foldedTwoRefusal, storedAsItIsRefusal } = mods.restoreGuards.createRestoreGuards({
      pathMod: pathMod, failNote: failNote, readText: readText, winPaths: winPaths, foldCase: foldCase,
      foldPath: foldPath, ancestorsOf: ancestorsOf, gitFold: gitFold, holdsNonAscii: holdsNonAscii,
      readsAsAscii: readsAsAscii, UNFOLDED_SPECS: UNFOLDED_SPECS, SHORT_SPECS: SHORT_SPECS,
      SHORT_NAME_RE: SHORT_NAME_RE, emptyTreeLike: emptyTreeLike, exactEntries: exactEntries,
      gitlinksAbove: gitlinksAbove, looksLikeRepo: looksLikeRepo, treeUnder: treeUnder, nulNames: nulNames,
      oddNames: oddNames, ignoreFiles: ignoreFiles, personalConfig: personalConfig, commitSaysAsItIs: commitSaysAsItIs
    });
    // a link's anchored, escaped info/exclude pattern (every wildcard, escape, comment/negation lead and space quoted)
    const excludePattern = (rel) => '/' + String(rel).replace(/[\\*?[\]!# ]/g, '\\$&');
    // the walk, with the shadow index at hand to name the embedded repositories, Git to say which of the folders a plain
    // rule of the work tree prunes it ignores (scanTree's opts.ignored), and, for a rewind, the target's own .gitignore
    // texts (targetIgnoreRules) and the folders that read case apart (scanTree's CASE APART)
    const scanFor = (workTree, gitDir, runIn, targetRules, probeCase) => {
      let cleared = false;
      return scanTree(workTree, {
        nested: function (rels) { return nestedRepos(runIn, workTree, rels); },
        ignored: async function (rels) {
          // asked with no line in the shadow repo's info/exclude: a line an earlier capture wrote (a link, a folder a rewind
          // kept out) is no rule of the work tree. Every capture and check writes its own lines again before Git reads it
          if (!cleared) { if (writeLinkExcludes(gitDir, [], [])) return null; cleared = true; }
          let ask = rels, below = [];
          let ci = await checkIgnored(runIn, ask.map(ignoreAsked), true);
          if (!ci.ok && ci.code === 128) {                 // one below a gitlink (its `.git` gone): Git never reads inside it
            const gitlinks = await gitlinksAbove(runIn, rels.map(function (r) { return { path: r }; }));
            if (gitlinks && gitlinks.length) {
              below = rels.filter(function (r) { return gitlinks.some(function (g) { return atOrBelow(r, g); }); });
              ask = rels.filter(function (r) { return below.indexOf(r) < 0; });
              ci = ask.length ? await checkIgnored(runIn, ask.map(ignoreAsked), true) : { ok: true, ignored: new Set() };
            }
          }
          if (!ci.ok) return null;
          return new Set(below.concat(ask.filter(function (r) { return ci.ignored.has(gitQuoted(ignoreAsked(r))); })));
        },
        targetRules: targetRules || null, probeCase: !!probeCase });
    };
    // the shadow repo's info/exclude: one anchored pattern per link, and per folder a rewind keeps out (scanTree's keptOut),
    // rewritten before every capture and before restore asks Git what it ignores (a link an earlier capture left out may be
    // a plain folder now; a normal capture keeps no folder out) -> null | why it could not be
    function writeLinkExcludes(gitDir, links, keptOut) {
      const kept = keptOut || [];
      if (links.some(function (l) { return /[\r\n]/.test(l.path); })) return 'a link\'s name holds a line break, so it cannot be left out';
      if (kept.some(function (p) { return /[\r\n]/.test(p); })) return 'a folder\'s name holds a line break, so it cannot be left out';
      try {
        fs.mkdirSync(pathMod.join(gitDir, 'info'), { recursive: true });
        /* the lines EXCLUDE_LINES put there (ensureExclude: the workspace repo never takes an attachment) are not the walk's to rewrite away:
           they are kept as they stand on disk, ahead of the links */
        let base = '';
        try {
          const have = new Set(fs.readFileSync(pathMod.join(gitDir, 'info', 'exclude'), 'utf8').split(/\r?\n/).map(function (l) { return l.trim(); }));
          base = EXCLUDE_LINES.filter(function (l) { return have.has(l); }).map(function (l) { return l + '\n'; }).join('');
        } catch (e) { if (!e || e.code !== 'ENOENT') failNote('checkpoint.exclude.read', e); }
        fs.writeFileSync(pathMod.join(gitDir, 'info', 'exclude'), EXCLUDE_HEADER + base + links.map(function (l) { return excludePattern(l.path) + '\n'; }).join('')
          + kept.map(function (p) { return excludePattern(p) + '\n'; }).join(''));
        return null;
      } catch (e) { return 'the list of links to leave out could not be written (' + String((e && e.code) || 'error').slice(0, 24) + ')'; }
    }
    /* pinAttributes — THE BYTES (undo review 7). The shadow repo's own info/attributes, Git's highest precedence over a
       .gitattributes anywhere in the work tree and the person's core.attributesFile, turns every conversion off, so Git stores
       and writes the bytes as they are: `text=auto` or an `eol` rule changed every line ending of a rewound and of an undone
       file (a shell script came back with CRLF, mixed endings were in no row), `ident` a $Id$, a filter or a
       working-tree-encoding what the blob held, each ok:true on both calls. An index an older store wrote holds the converted blob for
       a file whose stat it trusts, and `add -A` would keep that blob in the undo row: so the first operation on such a repo reads the index
       from the last commit again (`read-tree`; nothing but the shadow index changes; on a repo with no commit yet, only where Git lists
       no ref at all, as a Git killed from outside answers rev-parse's 1 too: undo review 8) and only then writes the file.
       BEFORE ANYTHING READS THE INDEX (undo review 8: readyShadowRepo, at the start of a capture and of a rewind). Read after a rewind's
       checks, it dropped what only the older index held: an `add -A` whose commit never ran, the FILE logs, counted as captured by the
       checks, then out of the capture as ignored, and gone: ok:true on both calls.
       EVERY TRACKED FILE HASHED ONCE, UNDER ITS OWN BOUND (undo review 8). A read index has no stat data, so the next `add -A` and `diff-index` hash every
       tracked file, past one call's 15 s from about 36000 files at 100% CPU; a killed add saves nothing, so every capture and rewind failed from
       then on. So `update-index --refresh` hashes them with the maintenance bound (runLong) and saves the stat data; REREAD_DUE marks that it is still
       due, and a capture or rewind past that bound too is refused and tries again next time. It stores nothing: a tracked path below a link standing since is read to compare it, as
       Git reads a path, and the capture's boundary then drops that path. A row an older store wrote keeps the bytes it
       stored, so a rewind to one is refused where a conversion could have changed them (storedAsItIsRefusal).
         -> null | why it could not be */
    const ATTRIBUTES_PIN = '* -text -ident -filter !working-tree-encoding\n';
    const REREAD_DUE = 'starnet-reread-due';
    async function pinAttributes(gitDir, runIn, runLong) {
      const file = pathMod.join(gitDir, 'info', 'attributes'), due = pathMod.join(gitDir, REREAD_DUE);
      let have = null;
      try { have = fs.readFileSync(file, 'utf8'); }
      catch (e) { if (!(e && e.code === 'ENOENT')) failNote('checkpoint.attributes', e); }
      try {
        if (have !== ATTRIBUTES_PIN) {
          if (fs.existsSync(pathMod.join(gitDir, 'index'))) {
            const head = await runIn(['rev-parse', '--verify', '-q', 'HEAD']);
            let read = null;
            if (head && head.code === 0) read = await runIn(['read-tree', 'HEAD']);
            else if (head && head.code === 1) {             // no commit yet, or a Git killed from outside: only no ref at all says the first
              const refs = await runIn(['for-each-ref', '--count=1', '--format=%(refname)']);
              if (refs && refs.code === 0 && !String(refs.stdout || '').trim()) read = await runIn(['read-tree', '--empty']);
            }
            if (!read || read.code !== 0) return 'Git could not read the last restore point again, to store every file as it is';
            fs.writeFileSync(due, '');
          }
          fs.mkdirSync(pathMod.dirname(file), { recursive: true });
          fs.writeFileSync(file, ATTRIBUTES_PIN);
        }
        if (!fs.existsSync(due)) return null;
        const fresh = await runLong(['update-index', '-q', '--refresh']);
        if (!fresh || fresh.code !== 0) return 'Git could not read every tracked file again' + (fresh && fresh.timedOut ? ' within its time limit' : '') + ', to store each as it is';
        fs.unlinkSync(due);
        return null;
      } catch (e) { return 'the rule that stores every file as it is could not be written (' + String((e && e.code) || 'error').slice(0, 24) + ')'; }
    }
    /* readPersonalConfig — what of the person's own Git config no -c pins by name, asked once per operation, and before a new shadow
       repo's `init` (a name-only list of the keys that matter, so as long as they are; a -c of its own in the list keeps its answer from being
       Git's 1, none, which a Git killed from outside gives too).
       HOOKS IN CONFIG (undo review 8). Since Git 2.54 a hook can be named in config (hook.<name>.event, hook.<name>.command), and
       core.hooksPath does not reach those: one that wrote in the work tree ran on the shadow repo's init, commit and reset, and the undo
       answered git_failed. Each name gets -c hook.<name>.enabled=false on every later call of that repo (pinnedConfig), the empty
       name too ([hook ""], keys hook..event and hook..command: -c hook..enabled=false; undo review 9, which found it skipped). A name
       holding '=' cannot be said to -c, so such a repo captures nothing while it stands.
       attributesFile: core.attributesFile is set (storedAsItIsRefusal). -> null | why it could not be */
    async function readPersonalConfig(gitDir, runIn) {
      const r = await runIn(['-c', 'starnet.asked=true', 'config', '-z', '--name-only', '--get-regexp', '^hook[.]|^starnet[.]asked$|^core[.]attributesfile$']);
      if (!r || r.code !== 0 || r.truncated) return 'Git could not say which hooks the person\'s Git config names, to keep them off the restore points';
      const keys = nulNames(r), names = new Set();
      for (const key of keys) { const m = /^hook\.(.*)\.[^.]+$/.exec(key); if (m) names.add(m[1]); }   // [hook ""] too: hook..command (undo review 9)
      const off = [];
      for (const name of names) {
        if (name.indexOf('=') >= 0) return 'the hook "' + name.slice(0, 60) + '" in the person\'s Git config cannot be kept off the restore points, as its name holds "="';
        off.push('-c', 'hook.' + name + '.enabled=false');
      }
      personalConfig.set(gitDir, { off: off, attributesFile: keys.indexOf('core.attributesfile') >= 0 });
      return null;
    }
    // what a shadow repo needs before anything reads or writes its index -> null | why it could not be
    async function readyShadowRepo(gitDir, runIn, runLong) {
      return (await readPersonalConfig(gitDir, runIn)) || pinAttributes(gitDir, runIn, runLong);
    }
    // the body line of every commit this store writes since the bytes are pinned: a commit without it is a row an older store wrote (storedAsItIsRefusal)
    const STORED_AS_IT_IS = 'starnet: every file stored as it is';
    /* prepareCapture — THE one boundary every capture passes before Git reads the work tree (commitSnapshot for a snapshot
       and for restore's pre-restore capture; reinitFromCurrentTree for the size-ceiling baseline). With the walk's result:
       0. the person's hooks in config are switched off by name and the shadow repo's info/attributes turns every conversion off (readyShadowRepo: readPersonalConfig,
          pinAttributes; a rewind has done this before its checks);
       1. every path the shadow index tracks below a folder the walk pruned is checked link by link (a tracked file under a
          .gitignore'd folder is still refreshed by `add -A`, through whatever its folders now are);
       2. the links are written to <gitDir>/info/exclude (rewritten every time, so a link that went away is captured again)
          and every tracked path at or below one is dropped from the shadow index (`rm --cached -r`, literal pathspecs; a link
          whose path holds a letter outside ASCII by the paths listUnder names, as Git's fold misses another spelling: undo
          review 7), and so is a tracked path through a Windows short name no listing shows (scanTree's aliasOn: with a
          link or a pruned folder to reach through it, `add -A` would read through a name the walk never saw);
       3. `check-ignore` then says which links Git ignores now. info/exclude is the weakest ignore source: a .gitignore
          negation (`!src/`, an allowlist .gitignore) beats it and re-includes the link. Each link it did NOT keep out is
          left out by an exclude PATHSPEC on the `add` instead, which no ignore rule overrides; an ignored link is never
          named in one (`add` refuses a pathspec that names an ignored path). A link inside a folder the shadow index
          records as a GITLINK (an embedded repository whose `.git` went away, so the walk entered it) makes check-ignore,
          like `add`, die with 128: Git never reads inside a gitlink, so such links are dropped and the question asked again;
       4. a rewind's capture (its walk pruned by the target's .gitignore too: scanTree's keptOut) leaves each folder only
          the target's rules prune (or a rule names only in another case, where the file system folds case: any capture)
          out of Git's view by its own info/exclude line, an IGNORE rule, so Git still refreshes
          what it tracks there (checked link by link, as in 1) and adds nothing new from it; check-ignore must then say Git
          ignores each, or the capture is refused (a pathspec would leave a tracked file stale in the undo row);
       5. returns the `add -A` the caller must run (`add(runIn)`) and the links left out of Git's view (`links`); for a
          rewind's capture, `forced` (restoreUncapturedConflicts: files in such a folder that the rewind writes over or
          deletes and no rule of the work tree ignores, each on a path its checks walked) are then added by name (`add -f`).
       Two names Git reads as one, wherever the walk or the checks listed them, refuse every capture before its `add` (TWO
       NAMES GIT READS AS ONE, below): a rewind's with the rewind's own refusal (`refusal`).
         -> { ok:true, links, add(runIn) } | { ok:false, reason } | { ok:false, refusal } (a rewind's capture) */
    async function prepareCapture(workTree, gitDir, runIn, scanIn, forced, runLong) {
      // a rewind has done this before its checks (restoreDetailed)
      const unready = scanIn ? null : await readyShadowRepo(gitDir, runIn, runLong || runIn);
      if (unready) return { ok: false, reason: 'restore point skipped: ' + unready };
      const scan = scanIn || await scanFor(workTree, gitDir, runIn);
      if (!scan.ok) return { ok: false, reason: 'restore point skipped: the folder could not be checked for links, because ' + scan.reason };
      const removals = new Set(), indexed = fs.existsSync(pathMod.join(gitDir, 'index'));
      if (scan.prunedDirs.length && indexed) {
        const tracked = await listUnder(runIn, scan.prunedDirs);
        if (!tracked) return { ok: false, reason: 'restore point skipped: the files it tracks below ignored folders could not be listed to check them for links' };
        for (const p of tracked) {
          const hit = await scan.linkOnPath(p);
          if (hit) removals.add(hit.spelled);
        }
        if (scan.refusal()) return { ok: false, reason: 'restore point skipped: the folder could not be checked for links, because ' + scan.refusal() };
      }
      if (winPaths && indexed && (scan.links.length || scan.prunedDirs.length)) {
        const shortNamed = await oddNames(runIn, SHORT_SPECS);
        if (!shortNamed) return { ok: false, reason: 'restore point skipped: the files it tracks by a name like a Windows short name could not be listed to check them for links' };
        for (const p of shortNamed) {
          const q = await scan.aliasOn(p);
          if (q) removals.add(q);
        }
        if (scan.refusal()) return { ok: false, reason: 'restore point skipped: the folder could not be checked for links, because ' + scan.refusal() };
      }
      // TWO NAMES GIT READS AS ONE (undo review 9), side by side in a folder that reads case apart, in any folder the walk or the checks listed but
      // inside an embedded repository or a `.git` folder (one pair kept for each folder, no list to fill: undo review 10): `add -A` takes only one,
      // and Git for Windows' fscache gave it the other's length, so a capture stored the first bytes of the person's file. Every capture is refused
      // before its `add`, a rewind's too (undo review 12: refused after it, a rewind left those bytes staged with the twin's stat, and once the
      // person moved the file aside the next capture committed them, the twin's own bytes in no row). A capture of its own walk is skipped; a
      // rewind's answers the rewind's refusal (twinsRefusal), and every folder holding a file `add` reads was listed by now (the walk, the checks
      // before the capture, and step 1 above)
      const twins = scan.caseTwins();
      if (twins && scanIn) return { ok: false, refusal: twinsRefusal(twins) };
      if (twins) return { ok: false, reason: 'restore point skipped: "' + twins.first + '" and "' + twins.second + '" stand side by side in a folder that reads case apart, and Git reads them as one name, so a capture could store one of them as the other or not at all' };
      let links = scan.links.slice().sort(function (a, b) { return byText(a.path, b.path); });
      for (const l of links) removals.add(l.path);
      const unfoldedLinks = foldCase && indexed ? links.map(function (l) { return l.path; }).filter(function (p) { return holdsNonAscii(p); }) : [];
      if (unfoldedLinks.length) {
        const spelled = await listUnder(runIn, unfoldedLinks);
        if (!spelled) return { ok: false, reason: 'restore point skipped: the files it tracks below a link could not be listed to leave them out' };
        for (const p of spelled) removals.add(p);
      }
      let kept = (scan.keptOut || []).slice();
      const unwritten = writeLinkExcludes(gitDir, links, kept);
      if (unwritten) return { ok: false, reason: 'restore point skipped: ' + unwritten };
      if (removals.size) {
        const rm = await gitWithPathspecs(runIn, gitDir, ['rm', '--cached', '-r', '-f', '-q', '--ignore-unmatch'], Array.from(removals).map(function (p) { return literalSpec(p); }));
        if (!rm || rm.code !== 0) return { ok: false, reason: 'restore point skipped: Git could not drop what it tracked behind a link (' + String((rm && rm.code) != null ? rm.code : 'error') + ')' };
      }
      // each link is asked and matched in check-ignore's own spelling (ignoreAsked)
      let ci = await checkIgnored(runIn, links.map(function (l) { return ignoreAsked(l.path); }));
      if (!ci.ok && ci.code === 128) {
        const gitlinks = await gitlinksAbove(runIn, links);
        if (gitlinks && gitlinks.length) {
          links = links.filter(function (l) { return !gitlinks.some(function (g) { return atOrBelow(l.path, g); }); });
          ci = await checkIgnored(runIn, links.map(function (l) { return ignoreAsked(l.path); }));
        }
      }
      if (!ci.ok) return { ok: false, reason: 'restore point skipped: Git could not say which links it leaves out (' + String(ci.code) + ')' };
      if (kept.length) {
        let ck = await checkIgnored(runIn, kept.map(ignoreAsked), true);
        if (!ck.ok && ck.code === 128) {                  // one below a gitlink: Git never reads inside it anyway
          const gitlinks = await gitlinksAbove(runIn, kept.map(function (p) { return { path: p }; }));
          if (gitlinks && gitlinks.length) {
            kept = kept.filter(function (p) { return !gitlinks.some(function (g) { return atOrBelow(p, g); }); });
            ck = await checkIgnored(runIn, kept.map(ignoreAsked), true);
          }
        }
        if (!ck.ok) return { ok: false, reason: 'restore point skipped: Git could not say which folders it leaves out (' + String(ck.code) + ')' };
        const stillRead = kept.find(function (p) { return !ck.ignored.has(gitQuoted(ignoreAsked(p))); });
        if (stillRead != null) return { ok: false, reason: 'restore point skipped: Git would still read "' + stillRead + '", a folder the restore point ignores' };
      }
      const unignored = links.filter(function (l) { return !ci.ignored.has(gitQuoted(ignoreAsked(l.path))); }).map(function (l) { return l.path; });
      const excludes = unignored.map(function (p) { return literalSpec(p, 'exclude'); });
      return {
        ok: true, links: links,
        add: async function (runAdd) {
          const all = await (excludes.length ? gitWithPathspecs(runAdd, gitDir, ['add', '-A'], [':(top)'].concat(excludes)) : runAdd(['add', '-A']));
          if (!all || all.code !== 0 || !(forced && forced.length)) return all;
          return gitWithPathspecs(runAdd, gitDir, ['add', '-f'], forced.map(function (p) { return literalSpec(p); }));
        }
      };
    }
    // the links a capture left out, as a result / index row records them, sorted (additive; absent when there were none)
    function linkFields(links) {
      if (!links || !links.length) return {};
      const sorted = links.slice().sort(function (a, b) { return byText(a.path, b.path); });
      return { links: sorted.slice(0, LINKS_RECORDED_MAX).map(function (l) { return { path: l.path, kind: l.kind }; }), linksTotal: links.length };
    }
    // the same left-out links as a row, as a SET: a row recorded before links were sorted still dedups
    function sameLinks(row, links) {
      const want = linkFields(links), have = { links: (row && row.links) || [], linksTotal: (row && row.linksTotal) || 0 };
      const names = function (list) { return (list || []).map(function (l) { return l.path + '\0' + l.kind; }).sort(byText).join('\n'); };
      return (want.linksTotal || 0) === have.linksTotal && names(want.links) === names(have.links);
    }

    // gitDir -> clock ms before which snapshot() skips the automatic size pass (set when a pass ends over the ceiling)
    const maintenanceRetryAt = new Map();
    function maintenanceDue(gitDir) { const at = maintenanceRetryAt.get(gitDir); return !(at > clock.now()); }

    /* enforceSizeCeiling — bound the shadow repo's on-disk footprint. `git add -A` on every mutating turn writes
       a fresh blob per changed file; over months of 24/7 use the object store bloats even though only the last
       `keep` snapshots are reachable via the index (rollback older than that is already impossible). Strategy:
       1) `git gc --prune=now` — the cheap, LOSSLESS reclaim of loose/unreferenced objects (the dominant bloat
          from add churn + pruned blobs). Every indexed snapshot SHA stays intact + restorable.
       2) if it's STILL over ceiling after gc, RE-INIT from the current tree: the object store is unbounded only
          because deep history is retained, yet that history is unreachable via the index (>keep). Re-init makes a
          fresh single-commit repo of the current worktree, then RE-STAMPS the index to that one commit. This
          sacrifices the older in-index rollback points to keep disk bounded — a disclosed, honest tradeoff, taken
          ONLY past the ceiling. Fail-open: any git failure leaves the repo as-is (never crash a run).
       gc and the re-init add/commit get maintenanceTimeoutMs (120 s default), not the snapshot default, and every gc attempt
       is followed by sweepGitTemporaries. A pass that still ends over the ceiling (gc and re-init both failed, or the
       current tree alone is bigger than the ceiling) pauses snapshot()'s automatic passes for this git-dir for
       MAINTENANCE_BACKOFF_MS: re-running it on every mutating turn only restarted the same doomed gc, a stall inside
       the tool's time budget each time (#107 residual). An explicit enforceSizeCeiling() call always runs.
       Returns { swept, reinit, bytesBefore, bytesAfter, gcSucceeded, overLimit, leftoversRemoved } for tests/telemetry. */
    async function enforceSizeCeiling(aid, scope, meta) {
      if (!(maxRepoBytes > 0) || !repoExists(aid, scope)) return { swept: false, reinit: false };
      const gitDir = gitDirFor(aid, scope);
      const before = await repoBytes(gitDir);
      if (before <= maxRepoBytes) {
        maintenanceRetryAt.delete(gitDir);
        return { swept: false, reinit: false, bytesBefore: before, bytesAfter: before };
      }
      let gcSucceeded = false;
      // an explicit pass has read no config of the person's yet, and no hook of theirs runs on this repo either
      const unread = await readPersonalConfig(gitDir, function (args) { return git(aid, scope, args); });
      if (unread) { failNote('checkpoint.gc', new Error(unread)); return { swept: false, reinit: false, bytesBefore: before, bytesAfter: before }; }
      // a gc killed on an earlier pass leaves packed-refs.lock / commit-graph locks / gc.pid that would refuse this one
      try { await clearStaleGitLocks(aid, gitDir); } catch (e) { failNote('checkpoint.staleLock', e); }
      try {
        const gc = await git(aid, scope, ['gc', '--prune=now', '-q'], maintenanceTimeoutMs);
        gcSucceeded = !!gc && gc.code === 0;
        if (!gcSucceeded) failNote('checkpoint.gc', new Error('Git maintenance ' + (gc && gc.timedOut ? 'timed out' : 'failed') + '; checkpoint storage may remain over limit'));
      } catch (e) { failNote('checkpoint.gc', e); }
      let leftovers = null;
      try { leftovers = await sweepGitTemporaries(gitDir); }
      catch (e) { failNote('checkpoint.gc.leftover', e); }
      let after = await repoBytes(gitDir);
      let reinit = false;
      if (after > maxRepoBytes) {
        reinit = await reinitFromCurrentTree(aid, scope, meta);
        after = await repoBytes(gitDir);
      }
      const overLimit = after > maxRepoBytes;
      if (overLimit) {
        maintenanceRetryAt.set(gitDir, clock.now() + MAINTENANCE_BACKOFF_MS);
        failNote('checkpoint.sizeCeiling.backoff', new Error('shadow repo still over the size ceiling after maintenance (' + after + 'B); automatic passes paused for 30 min'));
      } else maintenanceRetryAt.delete(gitDir);
      try { console.warn('[checkpoint] shadow repo for ' + aid + ' over ceiling (' + before + 'B) -> ' + (reinit ? 're-init' : (gcSucceeded ? 'gc' : 'maintenance failed')) + ' -> ' + after + 'B' + (leftovers && leftovers.removed ? ' (' + leftovers.removed + ' temp file(s) removed)' : '') + (overLimit ? ' (still over: automatic passes paused 30 min)' : '')); } catch (_) {}
      return { swept: true, reinit: reinit, bytesBefore: before, bytesAfter: after, gcSucceeded: gcSucceeded, overLimit: overLimit, leftoversRemoved: leftovers ? leftovers.removed : 0 };
    }
    // wipe the shadow git-dir and re-create a single baseline commit of the CURRENT worktree, then re-stamp the
    // index to that one snapshot. Returns true on success. Fail-open (false) leaves the repo untouched on error.
    async function reinitFromCurrentTree(aid, scope, meta, label) {
      try {
        const gitDir = gitDirFor(aid, scope);
        /* BUILD THE REPLACEMENT FIRST, DESTROY SECOND. Deleting the history and only then running
           init/add/commit meant any failure — disk full (the very state that trips the ceiling), or a
           stale index.lock — returned false with the WHOLE shadow repo already gone while the index kept
           advertising snapshots whose objects no longer existed: every rewind point a silent lie, and
           readIndexRaw's 'ok' meant the git rebuild never ran to notice. The fresh baseline is now proven
           in a SIDE git-dir; the old repo is removed only after commit + rev-parse succeed, and the swap
           is two renames with a restore on failure. */
        const fresh = gitDir + '.reinit';
        const cleanup = () => { try { fs.rmSync(fresh, { recursive: true, force: true }); } catch (e) { failNote('checkpoint.reinit.cleanup', e); } };
        cleanup();
        fs.mkdirSync(fresh, { recursive: true });
        personalConfig.set(fresh, personalConfig.get(gitDir));   // enforceSizeCeiling read it: no hook of the person's on the fresh repo's init either
        // add + commit re-hash the WHOLE current tree into the side repo: they get the maintenance bound, not 15 s.
        const gitAt = (dir, args, timeoutMs) => runGit(['--git-dir', dir, '--work-tree', workTreeFor(aid, scope)].concat(pinnedConfig(dir), args),
          timeoutMs ? { cwd: workTreeFor(aid, scope), timeoutMs: timeoutMs } : { cwd: workTreeFor(aid, scope) });
        if ((await gitAt(fresh, ['init', '-q'])).code !== 0) { cleanup(); return false; }
        try { ensureExclude(scope, fresh); } catch (e) { failNote('checkpoint.exclude.write', e); cleanup(); return false; }   // the replacement never takes an attachment
        // the same LINK BOUNDARY as every snapshot (prepareCapture): the fresh baseline never reads through a link either
        const runFresh = function (args) { return gitAt(fresh, args, maintenanceTimeoutMs); };
        const capture = await prepareCapture(workTreeFor(aid, scope), fresh, runFresh);
        if (!capture.ok) { failNote('checkpoint.reinit.links', new Error(capture.reason)); cleanup(); return false; }
        if ((await capture.add(runFresh)).code !== 0) { cleanup(); return false; }
        const com = await gitAt(fresh, ['commit', '-q', '--allow-empty', '-m', label || 'baseline (repo re-init: size ceiling)', '-m', STORED_AS_IT_IS], maintenanceTimeoutMs);
        if (com.code !== 0) { cleanup(); return false; }
        const sha = (await gitAt(fresh, ['rev-parse', 'HEAD'])).stdout.trim();
        personalConfig.delete(fresh);
        if (!cp.isValidId(sha)) { cleanup(); return false; }
        // Keep both the old objects AND an atomically restorable index until the new index is durable.
        // Otherwise an index write failure leaves stale rows pointing at history already deleted.
        const existing = await loadIndexResilient(aid);
        if (readIndexRaw(aid).status === 'unreadable') { cleanup(); return false; }
        const indexBackup = indexFileFor(aid) + '.reinit-index';
        try { writeFileDurable({ fs: fs, path: pathMod }, indexBackup, JSON.stringify(existing)); }
        catch (e) { failNote('checkpoint.reinit.indexBackup', e); cleanup(); return false; }
        const old = gitDir + '.old';
        try { fs.rmSync(old, { recursive: true, force: true }); } catch (e) { failNote('checkpoint.reinit.old', e); }
        try { fs.renameSync(gitDir, old); } catch (_) { cleanup(); return false; }
        try { fs.renameSync(fresh, gitDir); }
        catch (_) {
          // failed swap: put the original history back — a restore failure here is the one truly bad exit
          try { fs.renameSync(old, gitDir); } catch (e) { failNote('checkpoint.reinit.restore', e); }
          cleanup(); return false;
        }
        try {
          const size = await measure(aid, scope, sha);
          const others = existing.snapshots.filter(function (s) { return String((s && s.scopeId) || '') !== String((scope && scope.id) || ''); });
          const fullId = (scope && scope.prefix || '') + sha;
          saveIndex(aid, cp.record(cp.toIndex(others), Object.assign({
            id: fullId, runId: meta && meta.runId || '', turn: meta && meta.turn || 0, parentId: null, label: 'baseline (re-init)', files: size.files, bytes: size.bytes,
            scopeId: (scope && scope.id) || '', workTree: scope && scope.id ? scope.workTree : '', gitCommit: sha
          }, linkFields(capture.links)), { now: clock.now(), keep: keep }));
        } catch (e) {
          failNote('checkpoint.index.persist', e);
          try {
            fs.renameSync(gitDir, fresh);
            fs.renameSync(old, gitDir);
            fs.renameSync(indexBackup, indexFileFor(aid));
            cleanup();
          } catch (rollbackError) { failNote('checkpoint.reinit.rollback', rollbackError); }
          return false;
        }
        try { fs.rmSync(old, { recursive: true, force: true }); } catch (e) { failNote('checkpoint.reinit.old', e); }
        try { fs.unlinkSync(indexBackup); } catch (e) { failNote('checkpoint.reinit.indexBackup', e); }
        return true;
      } catch (_) { return false; }
    }

    /* snapshot — capture the agent's CURRENT workspace state (taken BEFORE a mutating tool, so it is the
       pre-mutation rollback point). Deduped by content: if nothing changed since the last snapshot, no new
       commit is made and the existing head is returned (created:false). Fail-open: returns null on any git error. */
    async function snapshot(agentId, meta) {
      meta = meta || {};
      if (!AID_RE.test(String(agentId || ''))) return null;
      const aid = String(agentId);
      const why = {};
      const result = await takeSnapshot(aid, meta, why);
      // a dedup (created:false) is a real, restorable point too: the net is working (for THAT root)
      const root = why.root || healthRootFor(aid, { id: '' });
      if (result) recordHealth(aid, root, true);
      else recordHealth(aid, root, false, why.reason);
      return result;
    }
    async function takeSnapshot(aid, meta, why) {
      const scope = externalScope(aid, meta.workTree, meta.authorizedWorkTree === true);
      why.root = healthRootFor(aid, scope, meta.workTree);
      if (!scope) { why.reason = 'this project root is not authorized for restore points'; return null; }
      if (!saveScope(aid, scope)) { why.reason = 'the project root for this restore point could not be recorded'; return null; }
      const result = await commitSnapshot(aid, scope, meta, null, why);
      // Check even a dedup or failed add/commit: those were exactly the paths that left oversized
      // temporary pack data untouched forever. Restore's internal pre-undo snapshot never sweeps.
      // Skipped while a pass in the last MAINTENANCE_BACKOFF_MS left this repo over the ceiling: re-running it
      // every turn only restarted the same doomed gc (#107 residual). The first over-ceiling pass always runs.
      let maintenance;
      if (maintenanceDue(gitDirFor(aid, scope))) {
        try { maintenance = await enforceSizeCeiling(aid, scope, meta); }
        catch (e) { failNote('checkpoint.sizeCeiling', e); }
      }
      if (!result) return null;
      if (maintenance && maintenance.reinit) {
        // The sweep replaced history. Never hand the caller the now-deleted pre-sweep SHA.
        try {
          const head = (await git(aid, scope, ['rev-parse', 'HEAD'])).stdout.trim();
          const row = cp.findById(loadIndex(aid), scope.prefix + head);
          if (!cp.isValidId(head) || !row) { why.reason = 'the size sweep replaced the history and its new restore point could not be read back'; return null; }
          result.id = row.id; result.created = true; result.files = row.files; result.bytes = row.bytes;
        } catch (e) { failNote('checkpoint.sizeCeiling.head', e); why.reason = 'the size sweep replaced the history and its new restore point could not be read back'; return null; }
      }
      if (maintenance && maintenance.swept) result.maintenance = maintenance;
      // A commit that is not a recorded row is not a restore point: restore() refuses any id outside the index, so
      // handing it out would let a caller offer an undo that cannot happen (an index write failure, or a dedup head
      // the index never recorded). Read through the same resilient loader restore() uses.
      let recorded = false;
      try { recorded = !!cp.findById(await loadIndexResilient(aid), result.id); }
      catch (e) { failNote('checkpoint.index.verify', e); }
      if (!recorded) {
        why.reason = readIndexRaw(aid).status === 'unreadable' ? 'the restore list could not be read just now'
          : 'the restore point was saved in Git but could not be added to the restore list';
        return null;
      }
      return result;
    }
    /* holds — does this restore point hold exactly these bytes at this path? "A restore point was saved" does not say so: a file a .gitignore lists,
       an upload or a kept copy (EXCLUDE_LINES), a file in an embedded repository and one changed since the capture are all outside it. The
       answer is the blob Git recorded, so none of those rules is modelled here. Every doubt answers no, and the caller then keeps a copy
       (save-first.js). It only reads, one commit that never changes, so it does not queue behind another run's snapshot. */
    async function holds(agentId, snapshotId, abs, bytes) {
      const aid = String(agentId || '');
      if (!AID_RE.test(aid) || !Buffer.isBuffer(bytes)) return false;
      try {
        const row = cp.findById(loadIndex(aid), snapshotId), scope = row && readScopeSaved(aid, row.scopeId);
        if (!scope) return false;
        const real = fs.realpathSync.native || fs.realpathSync;   // the names as the disk spells them, as Git recorded them
        const rel = pathMod.relative(real(workTreeFor(aid, scope)), real(abs));
        if (!rel || pathMod.isAbsolute(rel) || rel.split(pathMod.sep)[0] === '..') return false;
        const r = await git(aid, scope, ['--literal-pathspecs', 'ls-tree', '-z', row.gitCommit || snapshotId, '--', rel.split(pathMod.sep).join('/')]);
        const blob = r && r.code === 0 && /^100\d{3} blob ([0-9a-f]+)\t/.exec(String(r.stdout || ''));
        if (!blob) return false;
        const hash = require('node:crypto').createHash(blob[1].length === 64 ? 'sha256' : 'sha1');
        return hash.update('blob ' + bytes.length + '\0').update(bytes).digest('hex') === blob[1];
      } catch (e) { failNote('checkpoint.holds', e); return false; }
    }
    const asItIsHead = new Map();                       // git-dir -> the head last read as saying so, so a run of unchanged snapshots asks once
    async function headSaysAsItIs(gitDir, runIn, head) {
      if (asItIsHead.get(gitDir) === head) return true;
      const says = await commitSaysAsItIs(runIn, head);
      if (says) asItIsHead.set(gitDir, head);
      return says === true;
    }
    // does this commit's message hold STORED_AS_IT_IS, as a line of its own? -> bool | null (Git could not read it)
    async function commitSaysAsItIs(runIn, sha) {
      const c = await runIn(['cat-file', '-p', sha]);
      if (!c || c.code !== 0 || c.truncated) return null;
      return String(c.stdout || '').split('\n').indexOf(STORED_AS_IT_IS) >= 0;
    }
    /* commitSnapshot — the one snapshot code path, on an already-resolved scope. opts.always: commit even when
       nothing changed (--allow-empty) so the index gets its OWN labelled row (restore's pre-restore undo point);
       Maintenance belongs to public snapshot(), so restore's internal pre-undo capture cannot drop its target.
       opts.forced: the files restore's capture takes by name (prepareCapture). opts.beforeCommit(tree) -> null | refusal:
       restore's checks of what its reset will remove and of what its undo will list, on the tree the capture staged,
       before any commit or row (a refusal is why.refusal, and the answer null; so is a refusal prepareCapture answers a
       rewind's capture before its `add`: twinsRefusal).
       Fail-open: null on any git error, with why.reason (when a why object is passed) saying which step failed. */
    async function commitSnapshot(aid, scope, meta, opts, why) {
      meta = meta || {}; opts = opts || {}; why = why || {};
      const failed = function (step, r) { why.reason = gitFailure(step, r, aid, scope); return null; };
      try {
        fs.mkdirSync(workTreeFor(aid, scope), { recursive: true });
        fs.mkdirSync(gitDirFor(aid, scope), { recursive: true });
        // A Git command killed on an earlier operation (an add at its bound on a big first snapshot) left its lock.
        try { await clearStaleGitLocks(aid, gitDirFor(aid, scope)); } catch (e) { failNote('checkpoint.staleLock', e); }
        // init the shadow repo once (idempotent: re-running init on an existing repo is harmless), no hook of the person's on it either.
        if (!fs.existsSync(pathMod.join(gitDirFor(aid, scope), 'HEAD'))) {
          const unread = await readPersonalConfig(gitDirFor(aid, scope), function (args) { return git(aid, scope, args); });
          if (unread) { why.reason = 'restore point skipped: ' + unread; return null; }
          const ini = await git(aid, scope, ['init', '-q']);
          if (ini.code !== 0) return failed('init', ini);
        }
        // the exclude comes before the add; a repo older than the rule may still TRACK attachments, so they leave the NEXT commit (what its history
        // already holds is forgetAttachments' to replace)
        let excluded = false;
        try { excluded = ensureExclude(scope, gitDirFor(aid, scope)); } catch (e) { failNote('checkpoint.exclude.write', e); }
        if (excluded) await git(aid, scope, ['rm', '-r', '-q', '--cached', '--ignore-unmatch', '--'].concat(EXCLUDE_LINES.map(function (l) { return l.replace(/\/$/, ''); })));
        // THE LINK BOUNDARY: walk without following, leave every link out, drop what is tracked behind one (prepareCapture)
        const runHere = function (args) { return git(aid, scope, args); };
        const capture = await prepareCapture(workTreeFor(aid, scope), gitDirFor(aid, scope), runHere, opts.scan, opts.forced, function (args) { return git(aid, scope, args, maintenanceTimeoutMs); });
        if (!capture.ok) { if (capture.refusal) why.refusal = capture.refusal; else why.reason = capture.reason; return null; }
        const add = await capture.add(runHere);
        if (add.code !== 0) return failed('add', add);
        // opts.beforeCommit(tree) (restore's pre-restore capture): asked with the tree this commit will hold, before the
        // commit and its row; a refusal it answers is why.refusal, and nothing is committed or recorded
        if (opts.beforeCommit) {
          const wt = await git(aid, scope, ['write-tree']);
          const tree = String((wt && wt.stdout) || '').trim();
          if (wt.code !== 0 || !cp.isValidId(tree)) return failed('write-tree', wt);
          const refusal = await opts.beforeCommit(tree);
          if (refusal) { why.refusal = refusal; return null; }
        }
        const hasHead = (await git(aid, scope, ['rev-parse', '--verify', '-q', 'HEAD'])).code === 0;
        let unrecordedHead = false;
        if (hasHead && !opts.always) {
          const diff = await git(aid, scope, ['diff', '--cached', '--quiet', 'HEAD']);   // code 0 => nothing staged changed
          if (diff.code === 0) {
            const head = (await git(aid, scope, ['rev-parse', 'HEAD'])).stdout.trim();
            const fullId = scope.prefix + head;
            if (!(cp.isValidId(head) && cp.isValidId(fullId))) { why.reason = 'Git could not read the current restore point'; return null; }
            // Dedup only onto a RECORDED head: restore() refuses any id outside the index, so a head whose row was never
            // written (an index write failure) or was pruned is no restore point. Record a fresh commit of the same tree —
            // but never while the index is transiently UNREADABLE: recording then would rewrite it from .bak/empty.
            const dedup = Object.assign({ id: fullId, created: false, files: 0, bytes: 0, workTree: scope.id ? scope.workTree : '' }, linkFields(capture.links));
            if (readIndexRaw(aid).status === 'unreadable') return dedup;
            // ...and only while the head row names the same left-out links: a link that appeared (or went) with nothing
            // else changed is still a different restore point, recorded on its own row
            const headRow = cp.findById(await loadIndexResilient(aid), fullId);
            // ...and only onto a head that says it stores the bytes as they are: this tree was just read that way, so it gets a row that says so
            if (headRow && sameLinks(headRow, capture.links) && await headSaysAsItIs(gitDirFor(aid, scope), runHere, head)) return dedup;
            unrecordedHead = true;
          }
        }
        const label = meta.label != null ? String(meta.label) : 'snapshot';
        const commitArgs = ['commit', '-q', '-m', label, '-m', STORED_AS_IT_IS];
        if (!hasHead || opts.always || unrecordedHead) commitArgs.push('--allow-empty');   // baseline even for an empty workspace
        const com = await git(aid, scope, commitArgs);
        if (com.code !== 0) return failed('commit', com);
        const sha = (await git(aid, scope, ['rev-parse', 'HEAD'])).stdout.trim();
        if (!cp.isValidId(sha)) { why.reason = 'Git could not read the new restore point'; return null; }
        const fullId = scope.prefix + sha;
        if (!cp.isValidId(fullId)) { why.reason = 'Git could not read the new restore point'; return null; }
        const size = await measure(aid, scope, sha);
        try {
          /* THE RESILIENT LOADER, not the sync one. `loadIndex` reads only index.json + index.json.bak and returns
             an EMPTY index on failure — it deliberately never rebuilds, because git is async. snapshot() IS async,
             and it was the one await-capable caller still using the sync loader (the module's own docstring says
             loadIndexResilient is "used by every await-capable caller (snapshot/restore/the list route)").

             The cost of the shortcut: after a crash that lost index.json AND its .bak while the shadow repo
             survived, the very next mutating tool call recorded on top of an EMPTY index and persisted ONE entry.
             From then on readIndexRaw reports 'ok', so loadIndexResilient short-circuits and never reaches the
             git-log rebuild again — the rewind UI showed a single restore point and restore() refused every
             surviving commit, permanently. The header's law is "the shadow git COMMITS are the truth; index.json
             is just a cache of them", and this was the one writer that did not honour it. It also made the catch
             below false: a commit missing from a NON-empty index is not restorable via restore() at all. */
          /* ONE ROW PER COMMIT: with no index.json yet (an agent's FIRST snapshot), the resilient load rebuilds from git log,
             which already lists the commit just made, as a lossy row (no runId, no links) that findById returned first and
             that priorInScope made this row's own parent. Drop it; the row recorded below is the truthful one. */
          const prior = cp.toIndex((await loadIndexResilient(aid)).snapshots.filter(function (s) { return !(s && s.id === fullId); }));
          const priorInScope = prior.snapshots.slice().reverse().find(function (s) {
            return String((s && s.scopeId) || '') === scope.id;
          });
          const index = cp.record(prior,
            Object.assign({ id: fullId, runId: meta.runId, turn: meta.turn, parentId: priorInScope ? priorInScope.id : null,
              label: label, files: size.files, bytes: size.bytes, scopeId: scope.id,
              workTree: scope.id ? scope.workTree : '', gitCommit: sha }, linkFields(capture.links)),
            { now: clock.now(), keep: keep });
          saveIndex(aid, index);
        } catch (e) { failNote('checkpoint.index.persist', e); }
        return Object.assign({ id: fullId, created: true, files: size.files, bytes: size.bytes, workTree: scope.id ? scope.workTree : '' }, linkFields(capture.links));
      } catch (e) {                                                               // fail-open
        why.reason = 'the restore point could not be saved (' + String((e && e.code) || 'unexpected error').slice(0, 40) + ')';
        return null;
      }
    }

    /* restore — hard-reset the agent's work-tree to a snapshot (and remove the captured files created since). Only
       restores a snapshotId that is RECORDED in this agent's index — never an arbitrary ref. Returns false on any failure.

       UNDO THE UNDO. `reset --hard` + `clean -fd` used to run with no snapshot of the CURRENT state: the
       Commander's own hand edits since the last agent snapshot, and any new untracked file, were destroyed and
       existed nowhere in the shadow history (audit probe 09-22: an edited v3 and a new draft-by-commander.txt,
       both gone). Before touching the tree, restore now commits the current work tree — tracked changes AND
       untracked non-ignored files, through the SAME `add -A` path every snapshot uses, so the same ignore rules
       apply — as its own labelled 'pre-restore' row in this agent's index (always a new row, even when nothing
       changed, so the undo point is explicit). Restoring THAT id brings the edits and the untracked files back.
       If the pre-restore snapshot cannot be taken AND proven in the index, the restore REFUSES and the tree is
       untouched: a rewind must never destroy state it cannot give back.
       WHAT A REWIND REMOVES, exactly. Only `reset --hard` changes the tree. It deletes each file the pre-restore capture
       took that the target lacks (every one is in the undo row) and the folders that leaves empty, and writes each file
       the target holds over what stands at its path: a captured file (in the undo row), a captured file where the target
       holds a folder, or a folder the target holds as a FILE, with every file in it (each one captured: below) and the
       empty folders in it. Nothing else. A rewind runs NO `clean` (review round 5): after the pre-restore capture all
       `clean -fd` could still delete was a file no capture took, one the CURRENT ignore rules exclude (an ignored .env, a
       *.log, a folder only the current .gitignore lists), once reset had written a target .gitignore without that rule:
       gone for good, undo or not (trunk d5024f5a did the same). So a file no capture took stays where it is, whatever the
       target's .gitignore says, and so does every link, embedded repository and `.git`, and every empty folder, at a path
       the target does not hold. At a path it holds or a folder above one, or at or below a folder it holds as a file, each
       of them but an empty folder refuses the rewind (NOTHING NO CAPTURE TOOK, below; restoreLinkConflicts); an empty
       folder there is deleted. Undoing such a rewind is itself a rewind, under the target's rules, and A REWIND'S WALK
       AND CAPTURE GO BY THE TARGET'S OWN .gitignore TOO (final review 2: targetIgnoreRules, every changed one: scanTree's
       keptOut): a folder a plain name in the target's .gitignore excludes (the node_modules the undo row's .gitignore
       listed), or one a plain name of either side names only in another case where the file system folds case, is pruned
       by the walk and left out of the capture by an info/exclude line, so what no capture took there stays where it is,
       out of the new undo row, and the walk never counts it: before, past the walk's budget, the undo of such a rewind
       was refused (link_check_failed), and within it the undo's capture took the whole folder and its reset deleted it.
       So is one the target holds paths in (undo closure: walked and captured whole, the undo of a rewind that had kept a
       node_modules' untracked files out took them and deleted them, and the rewind never listed the folder its undo then
       pruned, and could not list). There a file the rewind writes over or deletes (the target holds that path, a folder
       at it, or a FILE at a folder above it) that no rule of the work tree ignores is taken by name (forced,
       restoreUncapturedConflicts), one a rule of the work tree ignores refuses the rewind (NOTHING NO CAPTURE TOOK), and
       everything else in it stays where it is, untouched, as an ignored file does. A FILE a plain name of the target
       names (an .env) is kept out like such a folder (scanTree's keptFile, undo review 2). Which rule ignores a file is
       asked of the rules alone, whatever the shadow index still tracks below its name (undo review 6: the FILE logs or
       dist/sub, where the last capture saw a folder, was neither taken by name nor refused, and the reset deleted it).
       THE RULES A REWIND CHANGES (undo review 2; unfollowedRules). The two sides keep each other's ignored files in place
       only by plain names: a file or folder only a glob or a path rule ignored (a *.log, an .env next to a negation) was
       taken by the undo's own capture and deleted by its reset, held in its own undo row only. So a rewind is refused,
       untouched, when the .gitignore files (every case spelling where the file system folds case: IGNORE_FILES) of the
       tree its capture staged and of the target differ by a rule that is not one plain name, or when they differ at all
       and a .gitignore of either side, or one the walk read, holds a negation or a NUL byte. The rules it does not change
       ignore the same paths on both sides, a glob too, so they never refuse it.
       THE UNDO ROW RESTORES THROUGH THIS API (final review 2, undo closure, undo reviews 1-12). Every listing a restore's checks
       take of a whole folder splits under the runner's output limit (namesIn from the tree's root entries down; listUnder
       and gitlinksAtOrBelow by treeUnder, which never reads the entry list of a folder above what it lists), and a flat
       folder whose own entry list passes it refuses a rewind before anything is touched. What the undo of a completed
       rewind needs of Git is taken before the rewind's commit, on the tree its capture staged (beforeCommit), and refuses
       it untouched when Git cannot give it: the undo's write list (removedByReset: the same paths of the same tree, asked
       the same way); its list of what its reset writes over (rewrites: split on the target's tree as the undo splits it, and
       on this one, namesBothWays: undo review 12); its read of the .gitignore files its row holds where they differ from the target's (ignoreTexts: the
       same blobs, read the same way); its link listing, what the target and the undo row hold at or below each link,
       pruned folder and embedded repository its walk will find: this walk's, which pruned by the rules of both sides, and
       the folders the reset makes that those rules prune (scanTree's prunedOnChain); its walk and its checks' listings,
       counted exactly on the tree the reset leaves (scanTree's afterReset: undo review 2, an estimate that kept every
       folder the reset empties refused the undo of a completed rewind that removed more than it wrote), against the entry
       budget, and the depth of every folder the reset writes into, a gitlink's own empty folder too, as the undo counts
       it: from the root where its walk goes, and from the folder its link check lists in full where it does not (a folder
       it prunes at or below a FILE the reset turns into a folder; undo review 1: a rewind to a point an older store or a
       bigger budget recorded wrote more than the walk allows, and its undo was refused; undo review 4: the same below
       such a folder, and one level down for a gitlink); its rules (THE RULES A REWIND CHANGES), its repositories
       (repoOnPath) and its gitlinks (gitlinkOverFiles, gitlinkOverFile), each the rewind's own check with the two trees
       trading places, so the undo's walk skips the repositories this walk skipped (undo review 3) and its check of what
       it deletes finds no gitlink where its row holds a file (undo review 4); and its links: neither tree records a
       symbolic link (symlinkRefusal), so its link check meets none its rewind made (undo review 5: a link an older
       capture recorded, made by the reset where Git makes links, refused the undo on every try); and its names (namesReadApart:
       the same pair of trees, and each name spelled one way on disk too, so the undo finds none spelled apart: undo review 7);
       and its folders' case (foldedTwoRefusal's CASE APART and WHAT GIT LEAVES, undo reviews 9-11: no folder the checks list reads case apart but one the reset
       empties, each entry spelled as it stands at every component, none of them in use; every folder whose entries the reset changes was asked here, or is one
       it empties that holds no name with no letter A-Z beside another, or holds nothing and is one its undo empties as it was written, below a folder that holds
       besides it, and besides every other such folder, a name with a letter A-Z, with no gitlink in it; no folder holds something on both sides of the reset with a
       name with a letter A-Z on one side only; no folder the reset must remove holds a gitlink's empty folder; and every path in play is spelled as the disk
       spells it. So every folder whose entries the undo changes, the reset having left it as these checks count, or having left a folder it was to remove
       standing, holding nothing or what Git could not delete, is one its walk can ask, one it empties or one that holds nothing below such a folder, and every
       folder there that reads case apart is one the undo empties as it was written, what it writes spelled as that folder stands); and no file the reset
       deletes or writes over is in use (IN USE, undo review 12: Git leaves the one and stops at the other, its index unwritten, which no check of the undo was
       made for), so the reset these checks counted is the reset Git does, as far as the file system answers before it.
       The undo's removal list is
       this rewind's own write list, and what it lists of a folder the reset turns a file into is part of that list too.
       Rows: test/checkpoint-store-capped.test.js, test/checkpoint-undo-closure.test.js, test/checkpoint-undo.test.js, test/checkpoint-undo-gitlinks.test.js,
       test/checkpoint-undo-reads.test.js, test/checkpoint-undo-older.test.js, test/checkpoint-undo-case.test.js, test/checkpoint-undo-folders.test.js and
       test/checkpoint-undo-held.test.js.
       What that does not cover (deferred: the lane test header): wall time, the walk's deadline, the runner's 15 s per Git call and the maintenance bound of the one
       hash of every tracked file on an older shadow repo (pinAttributes), which depend on the machine (an undo refused for it is pre_restore_failed or link_check_failed, untouched);
       and a reset Git stopped or left incomplete over what these checks could not see (a program that opens a file after them, one that maps a file as data with no
       handle open, a file whose permissions let it be written but not deleted, a Git killed from outside or past that 15 s), its undo row holding every byte and its undo refused,
       where the tree it left would be, until what the refusal names is moved aside.
       NOTHING NO CAPTURE TOOK IS REPLACED OR DELETED (review round 6; trunk d5024f5a did both, with ok:true). Reset writes
       the target's paths whatever the index says of what stands there, so before even the pre-restore capture
       restoreUncapturedConflicts refuses a rewind that would overwrite or delete what no capture can take: a file Git
       ignores where the target holds a file (the person's newer, ignored .env) or a folder (an ignored `logs` file where
       the target holds logs/), by its rules alone, also while the shadow index tracks logs/a.txt from a capture before
       the rule (undo review 6: deleted or written over, ok:true; trunk d5024f5a the same), a file inside an embedded
       repository (by a rule broader than Git's: any folder holding a `.git` of any kind, a linked worktree's gitfile or a
       `.git` link too, that the shadow index tracks no path below; review 6.2) or below a folder the shadow index
       records as a gitlink, and, in a folder the target holds as a FILE, any of those, an embedded repository or a
       `.git` (a clone's history and its uncommitted work) ('uncaptured_in_path', the path named;
       'uncaptured_check_failed' when Git could not list what the check needs, test/checkpoint-store.test.js row 4d).
       Moving that path aside, then rewinding again, is the person's explicit choice.
       A REMOVAL RESET COULD NOT DO is an incomplete rewind: Git only warns when it cannot unlink a file (one another
       program holds open, or runs from) and still exits 0, so a rewind that would delete or write over a file in use is
       refused before its commit (foldedTwoRefusal's IN USE, undo review 12: test/checkpoint-undo-held hl1, hl2, hpc; and
       hw1, hg1, hg2, a file written over, where Git exits 128 with its index unwritten), and after the reset leftByReset
       looks for each file it was to delete: one a program opened after the checks, still there, answers 'git_failed' with
       the undo row's id and the file named (detail), never ok, and that undo row restores every path and byte where the
       checks that rest on Git removing a folder let the rewind go (test/checkpoint-undo-held hpc, hp7, hp8, the hold taken
       just before the reset): a folder whose undo that would strand is refused first (WHAT GIT LEAVES, at foldedTwoRefusal).
       What it was to delete is listed before the pre-restore commit (removedByReset): a rewind Git cannot list it for is
       refused, untouched ('uncaptured_check_failed', no undo row), never run with a deletion it could not check afterwards.
       A reset that stops partway (exit code not 0) answers 'git_failed' with the undo row's id too; what can stop it is
       asked before the commit (scanTree's STOPS and IN USE).
       LINKS (lane checkpoint-links): before even the pre-restore capture, restoreLinkConflicts refuses a rewind that would
       write or delete through a link ('link_in_path', or 'link_check_failed' when the folder could not be checked).
       NAMES GIT AND THE FILE SYSTEM READ APART: before its commit, namesReadApart and foldedTwoRefusal refuse a rewind where a letter outside A-Z,
       or a Windows short name's shape, would let Git reach a path by a name no lookup here reads as it, and one where a folder reads case apart,
       or changes where no name can ask whether it does (foldedTwoRefusal's CASE APART) ('uncaptured_check_failed').
       A ROW AN OLDER STORE WROTE: before anything is touched, storedAsItIsRefusal refuses a rewind to one where a conversion could have changed its bytes ('uncaptured_check_failed').
         restoreDetailed(agentId, id) -> { ok, reason?, detail?, preRestoreId?, links?, paths?, left? }   restore(agentId, id) -> bool
       links: the links named (a refusal), or left where they were (ok); paths: what no capture took in the way
       ('uncaptured_in_path'); left: up to 4 files reset was to delete and could not (an incomplete rewind, 'git_failed'). */
    /* restoreLinkConflicts — RESTORE NEVER WRITES OR DELETES THROUGH A LINK. `reset --hard` writes every path of the target
       tree and deletes every tracked path the target lacks; through a link either lands outside the work tree (probes C',
       E, F: an npm-link rewind emptied the linked ../mylib and reported ok). Every path of the target tree and every path
       the shadow index tracks now, at or below a link the walk found, a folder it pruned or an embedded repository, is
       walked through the walk's listings (`ls-files --with-tree` lists both, case-folded where the file system folds case,
       by the walk's fold where the link's path holds a letter outside ASCII; listUnder, never one capped call).
       One that is a link, or lies below one, refuses the WHOLE rewind before anything is touched and names the link and the
       file: Git's reset is all or nothing, so the refused file is the refused restore. Then a folder the target holds as a
       file (replacedFolders) refuses it too when a link lies anywhere below that folder. The folders asked: every folder
       above a link, a `.git` link or a real `.git` folder the walk found, every folder it did not enter and those above it,
       and every listed path that is a plain folder now (one inside a folder the walk did not enter: r3, build/sub under an
       ignored build/, proj/sub in an embedded repository). The links counted: the ones the walk found, its `.git` links
       (Git never reads one, so it is never in `links`) and, for a folder at, above or inside one the walk did not enter,
       and for every real `.git` folder at or below it, every link in it, listed now in full (scan.linksBelow, within the
       walk's budget, a `.git` interior with an entry count of its own; it enters a real `.git` as remove_subtree does: r4,
       a clone's linked .git/hooks, a .git/lfs junction).
       A link no restored path passes through stays where it is: the pre-restore capture leaves it out of Git's view
       (prepareCapture), so `reset` never tracks it, and a rewind runs no `clean`. */
    async function restoreLinkConflicts(aid, scope, sha, scan) {
      const unwalked = scan.prunedDirs.concat(scan.nestedDirs);
      const candidates = scan.links.map(function (l) { return l.path; }).concat(unwalked);
      // the walk listed every folder Git can enter, none holds a link, and no folder below the root holds a real `.git`
      if (!candidates.length && !scan.gitLinks.length && !scan.gitFolders.length) return null;
      const failed = function (detail) { return { ok: false, reason: 'link_check_failed', detail: detail }; };
      const runHere = function (args) { return git(aid, scope, args); };
      const paths = candidates.length ? await listUnder(runHere, candidates, sha) : [];
      if (!paths) return failed('the files of the restore point could not be listed to check them for links');
      const hits = [], folders = [];
      for (const p of paths) {
        const at = await scan.walkPath(p);
        if (at && at.link) { hits.push({ path: p, link: at.link }); if (hits.length >= 8) break; }
        else if (at && at.dir) folders.push(at.dir);   // a listed file that is a plain folder now
      }
      if (scan.refusal()) return failed('the folder could not be checked for links, because ' + scan.refusal());
      if (!hits.length) {
        const asked = new Map();                            // folded rel -> the work tree's spelling
        const ask = function (rel) { const f = foldPath(rel); if (!asked.has(f)) asked.set(f, rel); };
        for (const l of scan.links) ancestorsOf(l.path).forEach(ask);
        for (const g of scan.gitLinks) ancestorsOf(g).forEach(ask);
        const gitFolders = scan.gitFolders.slice();       // the walk's, plus any walkPath's on-demand listings above found
        for (const g of gitFolders) ancestorsOf(g).forEach(ask);
        for (const u of unwalked) { ancestorsOf(u).forEach(ask); ask(u); }
        folders.forEach(ask);
        const replaced = await replacedFolders(runHere, sha, asked);
        if (!replaced) return failed('the files of the restore point could not be listed to check the folders it replaces with a file');
        const keys = new Set();
        const hit = function (at, link) {
          const k = foldPath(at) + '\0' + foldPath(link);
          if (hits.length < 8 && !keys.has(k)) { keys.add(k); hits.push({ path: at, link: link, folder: true }); }
        };
        const strictlyInside = function (dir) { return unwalked.some(function (u) { return dir.indexOf(foldPath(u) + '/') === 0; }); };
        for (const dir of replaced) {
          if (hits.length >= 8) break;
          const at = asked.get(dir) || dir;                 // the folder as the work tree spells it (`dir` is case-folded)
          for (const l of scan.links) if (atOrBelow(l.path, dir)) hit(at, l.path);
          for (const g of scan.gitLinks) if (atOrBelow(g, dir)) hit(at, g);
          // a folder inside one the walk did not enter is listed in full itself; one at or above such folders, each of them,
          // and each real `.git` folder at or below it that no such folder holds
          const tops = strictlyInside(dir) ? [at] : unwalked.filter(function (u) { return atOrBelow(u, dir); })
            .concat(gitFolders.filter(function (g) { return atOrBelow(g, dir) && !strictlyInside(foldPath(g)); }));
          for (const top of tops) {
            if (hits.length >= 8) break;
            const found = await scan.linksBelow(top);
            if (!found) return failed('the folder could not be checked for links, because ' + scan.refusal());
            for (const f of found) hit(at, f);
          }
        }
      }
      if (!hits.length) return null;
      const first = hits[0];
      return { ok: false, reason: 'link_in_path', links: hits.map(function (h) { return { path: h.path, link: h.link }; }),
        detail: first.folder
          ? '"' + first.link + '" is a link (a junction, symbolic link or mount point) inside the folder "' + first.path
            + '", which the restore point holds as a file: rewinding would delete that folder, through the link. Nothing was changed; remove or rename that link, then rewind again'
          : '"' + first.link + '" is a link (a junction, symbolic link or mount point), and rewinding would write or delete "'
            + first.path + '" through it. Nothing was changed; remove or rename that link, then rewind again' };
    }
    /* restoreUncapturedConflicts — A REWIND NEVER REPLACES OR DELETES WHAT NO CAPTURE TOOK (restore's NOTHING NO CAPTURE
       TOOK). The pre-restore capture takes every tracked file and every untracked file Git does not ignore; what it cannot
       take is a file Git ignores, a file inside an embedded repository (Git records the folder as one gitlink) or below a
       folder the shadow index records as a gitlink, and a `.git`. An embedded repository is counted here more broadly than
       Git counts one, and so than the walk's looksLikeRepo: every folder holding a `.git` of any kind (a linked worktree's
       gitfile, a `.git` that is a link) that the shadow index tracks no path below (gitRepoAt, review 6.2). Reset only
       writes where the target differs from the work tree as the index sees it, so the paths asked are the target's own
       that the index lacks or the work tree holds as another type (`diff-index --diff-filter=DT <target>`, names only, and
       --ignore-submodules=none: a `.gitmodules` `ignore = all`, a work-tree file, hid a gitlink from it and from every check
       built on it, undo review 7: the person's FILE deleted where the target records one, ok:true; as
       long as what the rewind changes, never the whole tree, and never one capped call: namesIn, which answers null, a
       refusal, only when one folder's own entry list passes the runner's output limit) and the folders above
       them, each looked up in the walk's own listings (scan.entryAt: never through a link, as restoreLinkConflicts proved
       none lies on these paths):
         a file at one of those paths or folders: refused when it is inside a repository (one the walk found, a gitlink the
           index records, or a folder holding a `.git` that the index tracks no path below, above it), or untracked and Git
           ignores it, a batch at a time. Git's rules alone answer that (check-ignore --no-index, here and below): plain
           check-ignore names nothing the index tracks a path below, so a FILE where the last capture saw a folder (logs,
           the index still tracking logs/a.txt) was neither refused nor taken by name, and reset deleted it or wrote over
           it, ok:true, its undo ok:true without it (undo review 6: through the person's own rule, trunk d5024f5a the same;
           through a rule only the target holds, since 8808d408's keptOut and c8e20497's keptFile);
         a folder where the target holds a FILE (reset deletes it with all it holds; a gitlink there is no file: Git leaves
           that folder alone): refused when it is, or is inside, a repository (the same three), holds one or a gitlink the
           index records, a `.git` folder or file, or any file Git ignores (ls-files -o -i, that folder's pathspec alone: no
           link lies below it). It is asked with --directory first, so an ignored folder is named once, and then for every
           file without it: while the shadow index holds the folder's own path as a FILE (the last capture saw a file
           there), Git prints nothing for that folder with --directory (undo review 1: reset then deleted a folder of files
           no capture took, ok:true, through the person's own rule and through a folder only the target's .gitignore lists).
       Git's ignore rules are asked with the shadow repo's info/exclude rewritten for the links found now (writeLinkExcludes,
       as the capture right after does): a link an earlier capture left out may be a plain folder now, captured next. A
       file that only the lines for the folders the target's rules alone prune (scanTree's keptOut) make Git ignore is
       asked again without them: one no rule of the work tree ignores goes into `found.forced`, which the capture takes by
       name (prepareCapture), never refused and never left behind for reset to overwrite or delete, at a path the target
       holds and inside a folder it holds as a FILE alike. A listing of such a folder that the runner's output limit cut
       off before a file that refuses the rewind leaves files unnamed, so it is a check that failed.
       found.leaves: the write list, for restore's own listings before its commit (scanTree's prunedOnChain); found.madeDirs:
       the folders above it the reset makes (nothing stands there, or a file it replaces), for the undo's own count
       (scanTree's afterReset); found.fileDirs: those of them where a FILE stands now ({ dir: the target's spelling, file:
       on disk }), the folders its undo will find where its row holds a file and delete again, and found.fileLeaves the
       paths it writes where a FILE stands now ({ leaf, file }): gitlinkOverFile, and the depth its undo's link check lists
       below such a folder.
         -> null | { ok:false, reason:'uncaptured_in_path' | 'uncaptured_check_failed', detail, paths? } */
    async function restoreUncapturedConflicts(aid, scope, sha, scan, found) {
      const forced = found && found.forced;
      const failed = function (detail) { return { ok: false, reason: 'uncaptured_check_failed', detail: detail }; };
      const runHere = function (args) { return git(aid, scope, args); };
      const leaves = await namesIn(runHere, ['diff-index', '-z', '--ignore-submodules=none', '--no-renames', '--name-only', '--diff-filter=DT', sha], sha);
      if (!leaves) return failed('Git could not list what rewinding would write, to check what stands there');
      if (found) found.leaves = leaves;
      const above = new Map();                          // folded -> spelled: the target's folders above those paths
      for (const p of leaves) for (const a of ancestorsOf(p)) if (!above.has(foldPath(a))) above.set(foldPath(a), a);
      const files = [], dirs = [];                        // a file there now (at a path, or a folder) / a folder at a path
      for (const a of above.values()) {
        const at = await scan.entryAt(a);
        if (at && at.kind === 'file') files.push({ path: at.rel, folder: true });
        if (found && (!at || at.kind === 'file')) found.madeDirs.push(a);   // a folder the reset makes (nothing there, or a file it replaces)
        if (found && at && at.kind === 'file') found.fileDirs.push({ dir: a, file: at.rel });   // ...over a FILE, its undo's to delete again
      }
      for (const p of leaves) {
        const at = await scan.entryAt(p);
        if (at && at.kind === 'file') files.push({ path: at.rel, leaf: p });
        else if (at && at.kind === 'dir') dirs.push({ path: at.rel, leaf: p });   // a link here: restoreLinkConflicts refused it, in any spelling (listUnder)
        if (found && at && at.kind === 'file') found.fileLeaves.push({ leaf: p, file: at.rel });
      }
      if (scan.refusal()) return failed('the folder could not be checked, because ' + scan.refusal());
      if (!files.length && !dirs.length) return null;
      const nested = new Map(scan.nestedDirs.map(function (n) { return [foldPath(n), n]; }));
      const hits = [];
      const hit = function (h) { if (hits.length < 8) hits.push(h); };
      let excluded = false;
      const excludeLinks = function () { if (excluded) return null; excluded = true; return writeLinkExcludes(gitDirFor(aid, scope), scan.links, scan.keptOut); };
      const keptOut = (scan.keptOut || []).map(foldPath);
      const inKeptOut = function (p) { return keptOut.some(function (k) { return atOrBelow(p, k); }); };
      // a repository the walk found, or a gitlink the index records, at a folder above `rel` (gitlinks: folded) -> spelled | ''
      const repoAbove = function (rel, gitlinks) {
        for (const a of ancestorsOf(rel)) if (nested.has(foldPath(a)) || gitlinks.has(foldPath(a))) return a;
        return '';
      };
      // GIT'S OWN RULE, which looksLikeRepo is stricter than (review 6.2): Git (dir.c treat_directory) reads a folder the
      // shadow index tracks a path below as a plain folder, and any other folder whose `.git` is_nonbare_repository_dir
      // accepts (a linked worktree's gitfile, whose git-dir has a commondir; a `.git` that is a link to a repository) as an
      // embedded repository, recorded as one gitlink: no capture takes a file in it. So every folder holding a `.git` of
      // any kind that the index tracks no path below (none at or below a link: the capture drops those first) counts as a
      // repository here, whatever its `.git` holds, erring toward refusal.
      const linkSet = new Set(scan.links.map(function (l) { return foldPath(l.path); }));
      const underLink = function (p) { const f = foldPath(p); return linkSet.has(f) || ancestorsOf(f).some(function (a) { return linkSet.has(a); }); };
      const plainToGit = new Map();                       // folded folder -> whether the index tracks a path below it
      // -> the outermost such folder at or above `rel` (rel itself when it is a folder), spelled | '' | null (Git failed)
      const gitRepoAt = async function (rel) {
        for (const holder of await scan.gitHolders(rel)) {
          const k = foldPath(holder);
          if (!plainToGit.has(k)) {
            const r = await runHere(['ls-files', '-z', '--', literalSpec(holder)]);
            if (!r || (r.code !== 0 && !r.truncated)) return null;
            const recs = String(r.stdout || '').split('\0');
            recs.pop();                                   // '' after the last NUL, or a record the output limit cut off
            const below = recs.some(function (p) { return foldPath(p).indexOf(k + '/') === 0 && !underLink(p); });
            if (!below && r.truncated) return null;
            plainToGit.set(k, below);
          }
          if (!plainToGit.get(k)) return holder;
        }
        return '';
      };
      for (let i = 0; i < files.length && hits.length < 8; i += 256) {   // a reinstalled node_modules: stop at the named few
        const batch = files.slice(i, i + 256);
        const recs = await exactEntries(runHere, ['ls-files', '-z', '-s'], batch.map(function (f) { return f.path; }));
        const linked = recs ? await gitlinksAbove(runHere, batch) : null;
        if (!recs || !linked) return failed('the files the checkpoint tracks could not be listed to check what rewinding would replace');
        const tracked = new Set(recs.map(function (rec) { return foldPath(rec.slice(rec.indexOf('\t') + 1)); }));
        const gitlinks = new Set(linked), ask = [];
        for (const f of batch) {
          const repo = repoAbove(f.path, gitlinks) || await gitRepoAt(f.path);
          if (repo == null) return failed('the files the checkpoint tracks could not be listed to check what rewinding would replace');
          if (repo) hit(Object.assign({ repo: repo }, f));
          else if (!tracked.has(foldPath(f.path))) ask.push(f);
        }
        if (!ask.length || hits.length >= 8) continue;
        const unwritten = excludeLinks();
        if (unwritten) return failed(unwritten);
        const ci = await checkIgnored(runHere, ask.map(function (f) { return ignoreAsked(f.path); }), true);
        if (!ci.ok) return failed('Git could not say which files it ignores (' + String(ci.code) + ')');
        // one in a folder only the target's .gitignore lists (keptOut, left out of the capture by info/exclude) that no
        // rule of the work tree ignores is the capture's to take by name (forced): asked again without those lines
        const ignored = ask.filter(function (f) { return ci.ignored.has(gitQuoted(ignoreAsked(f.path))); });
        const kept = ignored.filter(function (f) { return inKeptOut(f.path); });
        let own = null;
        if (kept.length) {
          const bare = writeLinkExcludes(gitDirFor(aid, scope), scan.links, []);
          excluded = false;                               // the next check that needs the keptOut lines writes them again
          if (bare) return failed(bare);
          own = await checkIgnored(runHere, kept.map(function (f) { return ignoreAsked(f.path); }), true);
          if (!own.ok) return failed('Git could not say which files it ignores (' + String(own.code) + ')');
        }
        for (const f of ignored) {
          if (own && inKeptOut(f.path) && !own.ignored.has(gitQuoted(ignoreAsked(f.path)))) { if (forced) forced.push(f.path); }
          else hit(Object.assign({ ignored: true }, f));
        }
      }
      // what the target holds at each path named so far: a file, or a gitlink (no file: Git makes or leaves a folder there)
      const kinds = await targetKinds(runHere, sha, dirs.map(function (d) { return d.leaf; })
        .concat(hits.filter(function (h) { return h.leaf; }).map(function (h) { return h.leaf; })));
      if (!kinds) return failed('the files of the restore point could not be listed to check what rewinding would replace');
      for (const h of hits) if (h.leaf && kinds.get(foldPath(h.leaf)) === 'commit') h.folder = true;
      const replaced = dirs.filter(function (d) { return kinds.get(foldPath(d.leaf)) === 'blob'; }).map(function (d) { return d.path; });
      const ask = [];
      for (let i = 0; i < replaced.length && hits.length < 8;) {
        const chunk = [];
        for (let len = 0; i < replaced.length && (!chunk.length || len < 6000); i++) { chunk.push(replaced[i]); len += replaced[i].length + 24; }
        const below = await gitlinksAtOrBelow(runHere, chunk);
        const linked = below ? await gitlinksAbove(runHere, chunk.map(function (d) { return { path: d }; })) : null;
        if (!linked) return failed('the files the checkpoint tracks could not be listed to check what rewinding would delete');
        const gitlinks = new Set(linked);
        for (const d of chunk) {
          const df = foldPath(d), inside = function (list) { return list.find(function (x) { return atOrBelow(x, df); }); };
          const repo = nested.get(df) || repoAbove(d, gitlinks) || inside(scan.nestedDirs.concat(below)) || await gitRepoAt(d);
          if (repo == null) return failed('the files the checkpoint tracks could not be listed to check what rewinding would delete');
          const data = repo ? '' : inside(scan.gitFolders.concat(scan.gitFiles));
          if (repo) hit({ path: atOrBelow(repo, df) ? repo : d, replaced: d, repo: repo });
          else if (data) hit({ path: data, replaced: d, gitData: true });
          else ask.push(d);
        }
      }
      for (let i = 0; i < ask.length && hits.length < 8;) {
        const chunk = [];
        for (let len = 0; i < ask.length && (!chunk.length || len < 6000); i++) { chunk.push(ask[i]); len += ask[i].length + 24; }
        const specs = chunk.map(function (d) { return literalSpec(d); });
        const unwritten = excludeLinks();
        if (unwritten) return failed(unwritten);
        // with --directory first, so an ignored folder is named once (an entry printed above a folder: the folder itself
        // is ignored); what only the lines of the target's own folders ignore (keptOut) is the capture's to take, below
        const r = await runHere(['ls-files', '-z', '-o', '-i', '--exclude-standard', '--directory', '--'].concat(specs));
        if (!r || r.code !== 0 || r.truncated) return failed('Git could not list what it ignores in a folder rewinding would replace');
        for (const raw of String(r.stdout || '').split('\0')) {
          const e = raw.replace(/\/$/, '');
          if (!e || inKeptOut(e)) continue;
          const d = chunk.find(function (x) { return atOrBelow(e, foldPath(x)); });
          const top = d ? '' : chunk.find(function (x) { return atOrBelow(x, foldPath(e)); });
          if (d) hit({ path: e, replaced: d, ignored: true });
          else if (top) hit({ path: top, replaced: top, ignored: true });
        }
        if (hits.length) break;
        // then every file it ignores there, never --directory (the header: Git printed nothing above for a folder whose own
        // path the shadow index holds as a FILE); a folder name printed (an ignored embedded repository) is no file to take
        const every = await runHere(['ls-files', '-z', '-o', '-i', '--exclude-standard', '--'].concat(specs));
        if (!every || (every.code !== 0 && !every.truncated)) return failed('Git could not list what it ignores in a folder rewinding would replace');
        const recs = String(every.stdout || '').split('\0');
        recs.pop();                                       // '' after the last NUL, or a record the output limit cut off
        const take = [];
        for (const e of recs) {
          const d = e && chunk.find(function (x) { return atOrBelow(e.replace(/\/$/, ''), foldPath(x)); });
          if (!d) continue;
          if (!/\/$/.test(e) && inKeptOut(e)) take.push({ path: e, replaced: d });
          else hit({ path: e.replace(/\/$/, ''), replaced: d, ignored: true });
        }
        if (hits.length) break;
        if (every.truncated) return failed('Git could not list every file it ignores in a folder rewinding would replace');
        if (!take.length) continue;
        const bare = writeLinkExcludes(gitDirFor(aid, scope), scan.links, []);
        excluded = false;                                 // the next check that needs the keptOut lines writes them again
        if (bare) return failed(bare);
        const own = await checkIgnored(runHere, take.map(function (f) { return ignoreAsked(f.path); }), true);
        if (!own.ok) return failed('Git could not say which files it ignores (' + String(own.code) + ')');
        for (const f of take) {
          if (own.ignored.has(gitQuoted(ignoreAsked(f.path)))) hit(Object.assign({ ignored: true }, f));
          else if (forced) forced.push(f.path);
        }
      }
      if (!hits.length && scan.refusal()) return failed('the folder could not be checked, because ' + scan.refusal());   // gitHolders listed past the budget
      if (!hits.length) return null;
      const first = hits[0];
      const why = first.repo ? (foldPath(first.repo) === foldPath(first.path) ? 'it is an embedded Git repository' : 'it is inside the embedded repository "' + first.repo + '"')
        : first.gitData ? 'it is Git\'s own data' : 'Git ignores it';
      const where = !first.replaced
        ? 'and the restore point holds a ' + (first.folder ? 'folder' : 'file') + ' at that path: rewinding would ' + (first.folder ? 'delete' : 'replace') + ' it'
        : foldPath(first.replaced) === foldPath(first.path) ? 'and the restore point holds a file at that path: rewinding would delete that folder with all it holds'
          : 'inside the folder "' + first.replaced + '", which the restore point holds as a file: rewinding would delete that folder with it';
      return { ok: false, reason: 'uncaptured_in_path',
        paths: hits.map(function (h) { return h.replaced ? { path: h.path, folder: h.replaced } : { path: h.path }; }),
        detail: '"' + first.path + '" as it is now is in no restore point (' + why + '), ' + where + '. Nothing was changed; move it aside, then rewind again' };
    }
    /* removedByReset — what `reset --hard` will delete: each path the pre-restore capture's tree holds that the target
       lacks, and each it holds as another type (diff-tree DT, names only, --ignore-submodules=none as the write list asks,
       never one capped call: namesIn, so a rewind
       past a big install is not refused). That is also the undo's own write list (its diff-index DT, the same paths of the
       same tree asked the same way), so a rewind whose undo could not list what it writes is refused here instead.
       Listed BEFORE the pre-restore commit (commitSnapshot's beforeCommit), so when Git cannot give it, a flat folder
       whose own entry list passes the runner's output limit among them (namesIn's NOT COVERED), the rewind is refused with
       nothing touched and no undo row. Listed only after the reset (review minors R6-12), that answer came once the
       folder was deleted, and every restore of the undo row, or of any row holding the folder, was refused the same way
       (its write list overflowed in that folder too): the folder then lived only in the shadow repo. A path reset changes
       the type of is no file left behind once the index, the target's then, holds it (leftByReset).
         -> string[] | null */
    async function removedByReset(aid, scope, tree, sha) {
      return namesIn(function (args) { return git(aid, scope, args); },
        ['diff-tree', '-r', '-z', '--ignore-submodules=none', '--no-renames', '--name-only', '--diff-filter=DT', tree, sha], tree);
    }
    /* leftByReset — the files `reset --hard` was to delete and did not. Git only warns when it cannot unlink one (another
       program holds it open without delete sharing: a dev server's log, an open database, a running .exe) and still exits
       0. Each path of `due` (removedByReset, listed before the reset) must be gone: lstat only,
       never through a link (the capture left every link out of Git's view). A folder there now is no file left behind
       (the target holds that folder, or it was a gitlink, whose folder Git never deletes), and neither is a file the index,
       which is the target's now, holds at that path case-folded (a case-only rename) or at a folder above it.
         -> { count, paths: [first 4] } | null (Git could not list what the index holds at a file still there) */
    async function leftByReset(aid, scope, due) {
      const workTree = workTreeFor(aid, scope), still = [];
      for (let i = 0; i < due.length; i += 32) {
        const found = await Promise.all(due.slice(i, i + 32).map(async function (p) {
          try { return (await lstatAsync(pathMod.join(workTree, p))).isDirectory() ? '' : p; }
          catch (e) { return e && (e.code === 'ENOENT' || e.code === 'ENOTDIR') ? '' : p; }   // unreadable is not shown to be gone
        }));
        for (const p of found) if (p) still.push(p);
      }
      if (!still.length) return { count: 0, paths: [] };
      const asked = new Set(still);
      for (const p of still) for (const a of ancestorsOf(p)) asked.add(a);
      const recs = await exactEntries(function (args) { return git(aid, scope, args); }, ['ls-files', '-z', '-s'], Array.from(asked));
      if (!recs) return null;
      const held = new Set(recs.map(function (rec) { return foldPath(rec.slice(rec.indexOf('\t') + 1)); }));
      const left = still.filter(function (p) { return !held.has(foldPath(p)) && !ancestorsOf(p).some(function (a) { return held.has(foldPath(a)); }); });
      return { count: left.length, paths: left.slice(0, 4) };
    }
    async function restoreDetailed(agentId, snapshotId) {
      if (!AID_RE.test(String(agentId || '')) || !cp.isValidId(String(snapshotId || ''))) return { ok: false, reason: 'invalid' };
      const aid = String(agentId), fullId = String(snapshotId);
      // resilient load: if index.json was wiped but the commit still exists, a git-log rebuild re-admits it so
      // a rollback target survives an index loss (the commits are the truth).
      const record = cp.findById(await loadIndexResilient(aid), fullId);
      if (!record) return { ok: false, reason: 'unknown' };                       // refuse an id we didn't record
      const scope = record.scopeId ? readScope(aid, String(record.scopeId))
        : { id: '', workTree: defaultWorkTreeFor(aid), prefix: '' };
      if (!scope) return { ok: false, reason: 'unavailable' };                    // revoked/missing/mismatched project root
      const sha = record.gitCommit || fullId;
      if (!cp.isValidId(String(sha || ''))) return { ok: false, reason: 'invalid' };
      if (scope.id && fullId !== scope.prefix + sha) return { ok: false, reason: 'invalid' };   // root identity is part of the id
      // LINKS ON THE DESTINATION: one walk, checked against every path the rewind would write or delete, then reused by
      // the pre-restore capture's boundary. Refused here, nothing has been touched and no undo row was written. It prunes
      // by the target's own .gitignore too (targetIgnoreRules; WHAT A REWIND REMOVES, below)
      const runScan = function (args) { return git(aid, scope, args); };
      // before anything reads the shadow index: the first capture on a shadow repo an older store wrote reads the index again, and a
      // check that read the old one counted what only that held as captured (undo review 8: the person's ignored FILE deleted, ok:true)
      const gitDir = gitDirFor(aid, scope);
      if (repoExists(aid, scope)) {
        try { await clearStaleGitLocks(aid, gitDir); } catch (e) { failNote('checkpoint.staleLock', e); }
        const unready = await readyShadowRepo(gitDir, runScan, function (args) { return git(aid, scope, args, maintenanceTimeoutMs); });
        if (unready) return { ok: false, reason: 'pre_restore_failed', detail: 'restore point skipped: ' + unready };
      }
      const theirRules = await targetIgnoreRules(runScan, sha);
      if (theirRules === false) return { ok: false, reason: 'link_check_failed', detail: 'the .gitignore files of the restore point could not be read, to check the folder by them' };
      const scan = await scanFor(workTreeFor(aid, scope), gitDirFor(aid, scope), runScan, theirRules, true);
      if (!scan.ok) return { ok: false, reason: 'link_check_failed', detail: 'the folder could not be checked for links, because ' + scan.reason };
      const conflict = await restoreLinkConflicts(aid, scope, sha, scan);
      if (conflict) return conflict;
      // A ROW AN OLDER STORE WROTE, after the link check: it has listed every folder above a path the index or the target holds
      const older = await storedAsItIsRefusal(gitDir, runScan, workTreeFor(aid, scope), sha, scan);
      if (older) return older;
      // NOTHING NO CAPTURE TOOK: refused here too, before anything is touched; found.forced: the files in a folder only the
      // target's .gitignore lists that the rewind writes over or deletes, which the capture takes by name; found.leaves:
      // what it writes, found.madeDirs the folders it makes, found.fileDirs those it makes over a FILE, found.fileLeaves
      // what it writes where a FILE stands
      const found = { forced: [], leaves: [], madeDirs: [], fileDirs: [], fileLeaves: [] };
      const uncaptured = await restoreUncapturedConflicts(aid, scope, sha, scan, found);
      if (uncaptured) return uncaptured;
      // the folders the reset makes that the undo will prune (scanTree's prunedOnChain), outermost, once each
      const made = new Map(), onChain = new Map();
      for (const p of found.leaves) {
        const dir = p.lastIndexOf('/') > 0 ? p.slice(0, p.lastIndexOf('/')) : '';
        if (!dir) continue;
        if (!onChain.has(dir)) onChain.set(dir, scan.prunedOnChain(p));
        const f = onChain.get(dir);
        if (f && !made.has(foldPath(f))) made.set(foldPath(f), f);
      }
      // WHAT RESET WILL REMOVE, and what the undo will need of Git, taken on the tree the pre-restore capture staged, before
      // its commit: refused here, nothing has been touched and no undo row was written (THE UNDO ROW RESTORES THROUGH THIS
      // API, above)
      let due = null;
      const preWhy = {}, aheadModes = {}, backModes = {};
      const runHere = function (args) { return git(aid, scope, args); };
      const pre = await commitSnapshot(aid, scope,
        { runId: '', turn: 0, label: 'pre-restore (before rewinding to ' + String(sha).slice(0, 12) + ')' },
        { always: true, scan: scan, forced: found.forced, beforeCommit: async function (tree) {
          // NAMES GIT AND THE FILE SYSTEM READ APART (namesReadApart): this tree, the target and the work tree spell each one way
          const apart = await namesReadApart(runHere, scan, sha);
          if (apart) return apart;
          due = await removedByReset(aid, scope, tree, sha);
          if (!due) return { ok: false, reason: 'uncaptured_check_failed', detail: 'Git could not list what rewinding would remove, to check afterwards that it is gone' };
          // NOR DOES EITHER WAY MAKE A SYMBOLIC LINK (symlinkRefusal): neither the target nor this tree, its undo's target,
          // may record one
          const linkAhead = await linkRecords(runHere, sha, aheadModes);
          if (!linkAhead) return { ok: false, reason: 'link_check_failed', detail: 'the files of the restore point could not be listed to check them for symbolic links' };
          if (linkAhead.length) return symlinkRefusal(linkAhead, true);
          const linkBack = await linkRecords(runHere, tree, backModes);
          if (!linkBack) return { ok: false, reason: 'link_check_failed', detail: 'the files its undo would bring back could not be listed to check them for symbolic links' };
          if (linkBack.length) return symlinkRefusal(linkBack, false);
          // NOTHING IS WRITTEN OR DELETED BELOW A REPOSITORY (repoOnPath: Git's own reading, on this tree and the target)
          const inRepo = await repoOnPath(runHere, scan, tree, sha, found.leaves, due);
          if (inRepo === false) return { ok: false, reason: 'uncaptured_check_failed', detail: 'the files the checkpoint tracks could not be listed to check for an embedded repository on what rewinding would write or remove' + (scan.refusal() ? ', because ' + scan.refusal() : '') };
          if (inRepo) return repoRefusal(inRepo);
          // NOR IS A GITLINK ADDED OR DROPPED OVER A FOLDER OF FILES (gitlinkOverFiles: the undo would read that folder
          // otherwise, take its files or walk it whole)
          const turned = await gitlinkOverFiles(runHere, scan, workTreeFor(aid, scope), tree, sha, found.leaves, due);
          if (turned === false) return { ok: false, reason: 'uncaptured_check_failed', detail: 'the files the checkpoint tracks could not be listed to check the embedded repositories rewinding would add or drop' + (scan.refusal() ? ', because ' + scan.refusal() : '') };
          if (turned) return gitlinkRefusal(turned);
          // NOR IS ONE RECORDED WHERE A FILE STANDS, at its path or above it (gitlinkOverFile: its undo would have to delete
          // that folder again, and its own check refuses that)
          const overFile = await gitlinkOverFile(runHere, sha, found.fileLeaves, found.fileDirs);
          if (overFile === false) return { ok: false, reason: 'uncaptured_check_failed', detail: 'the files of the restore point could not be listed to check the embedded repositories rewinding would record where a file stands' };
          if (overFile) return gitlinkFileRefusal(overFile);
          // THE RULES THE REWIND CHANGES, read the same way its undo reads them (its targetIgnoreRules: the .gitignore files
          // of this very tree that differ from the target's), each in any case where the file system folds case: refused
          // unless they keep what they ignore in place both ways (unfollowedRules)
          const ignores = await runHere(['diff-tree', '-r', '-z', '--no-renames', '--name-only', tree, sha, '--', IGNORE_FILES]);
          const changed = ignores && ignores.code === 0 && !ignores.truncated ? nulNames(ignores) : null;
          const mine = changed ? await ignoreFiles(runHere, tree, changed) : false;
          const theirs = changed && mine !== false ? await ignoreFiles(runHere, sha, changed) : false;
          if (mine === false || theirs === false) return { ok: false, reason: 'link_check_failed', detail: 'the .gitignore files its undo would bring back could not be read, to check the folder by them' };
          const unfollowed = changed.length ? unfollowedRules(changed, mine, theirs, scan.ignoreNotes()) : '';
          if (unfollowed) {
            return { ok: false, reason: 'uncaptured_check_failed', detail: 'the rewind would change .gitignore rules beyond plain names: '
              + unfollowed + '. Its undo could not keep in place what those rules ignore, so nothing was changed. A rewind that changes no '
              + '.gitignore goes ahead, and so does one that changes only plain names in it (node_modules, dist/, /build) while no '
              + '.gitignore holds a negation or a NUL byte' };
          }
          // THE UNDO'S OWN LINK LISTING: what its index (the target) and its row (this tree) hold at or below each link,
          // pruned folder and embedded repository its walk will find (restoreLinkConflicts): this walk's, which pruned by
          // the rules of both sides, and the folders the reset makes that those rules prune. With this tree staged the
          // listing is of the same pair of trees, and a listing of more prefixes needs every folder entry list one of
          // fewer does (treeUnder), so a folder whose own entry list passes the runner's output limit refuses the rewind
          // here, untouched, instead of its undo
          const unwalked = scan.links.map(function (l) { return l.path; }).concat(scan.prunedDirs, scan.nestedDirs, Array.from(made.values()));
          const undoPaths = unwalked.length ? await listUnder(runHere, unwalked, sha) : [];
          if (!undoPaths) return { ok: false, reason: 'link_check_failed', detail: 'the files its undo would bring back could not be listed to check them for links' };
          // THE UNDO'S OWN COUNT of the tree the reset leaves, its walk's and its checks' (scanTree's afterReset): exact, so
          // the count an undo takes for its own undo is the one its rewind took, never past the budget (undo review 2: an
          // estimate that kept every folder the reset empties refused the undo of a completed rewind)
          const undoCount = await scan.afterReset(found.leaves, due, found.madeDirs, Array.from(made.values()), undoPaths);
          if (undoCount == null) return { ok: false, reason: 'link_check_failed', detail: 'the folder could not be checked for links, because ' + scan.refusal() };
          if (undoCount > scanLimits.maxEntries) {
            return { ok: false, reason: 'link_check_failed', detail: 'its undo would have to check more than ' + scanLimits.maxEntries + ' files and folders (' + undoCount + ')' };
          }
          // THE DEPTH its undo will meet: the deepest folder each write needs (its parent; for a gitlink its own, the empty
          // folder Git makes there), as the undo counts it. From the root where its walk goes; from the folder its link
          // check lists in full where it does not (scan.linksBelow, that folder level 0): a folder it prunes at or below a
          // FILE the reset turns into a folder, or that FILE's folder when it lies inside one it prunes (restoreLinkConflicts'
          // replaced folders; undo review 4: a rewind that made a pruned gen/ over the file gen, its folders six deep, and a
          // gitlink made one level past the depth, completed, and their undo was refused). Below any other folder the undo
          // does not enter, it lists only the paths of the two trees (listUnder), whatever their depth. A gitlink below
          // such a FILE was refused above (gitlinkOverFile), so only a write its walk enters, at the depth's edge, is
          // asked what it is (treeUnder's records)
          const unwalkedNow = scan.links.map(function (l) { return foldPath(l.path); }).concat(scan.prunedDirs.map(foldPath), scan.nestedDirs.map(foldPath), Array.from(made.keys()));
          const fileDirs = found.fileDirs.map(function (d) { return foldPath(d.dir); });
          const unwalkedAt = function (f) { return unwalkedNow.find(function (x) { return atOrBelow(f, x); }); };
          const tooDeep = function (p) {
            const f = foldPath(p), depth = f.split('/').length - 1;
            const u = unwalkedAt(f);
            if (u == null) return depth > scanLimits.maxDepth;
            const d = fileDirs.find(function (x) { return f.indexOf(x + '/') === 0; });
            if (d == null) return false;
            const top = d.length > u.length ? d : u;      // both on p's chain: the FILE's folder inside u, else u
            return depth - top.split('/').length > scanLimits.maxDepth;
          };
          const edge = found.leaves.filter(function (p) { return p.split('/').length === scanLimits.maxDepth + 1 && unwalkedAt(foldPath(p)) == null; });
          const edgeRecs = edge.length ? await treeUnder(runHere, sha, edge, true) : [];
          if (!edgeRecs) return { ok: false, reason: 'link_check_failed', detail: 'the files of the restore point could not be listed to check how deep its undo would walk' };
          const deep = found.leaves.find(tooDeep) || edgeRecs.find(function (rec) { return rec.slice(0, 7) === '160000 ' && rec.slice(rec.indexOf('\t') + 1).split('/').length === scanLimits.maxDepth + 1; });
          if (deep) return { ok: false, reason: 'link_check_failed', detail: 'its undo would have to check folders nested deeper than ' + scanLimits.maxDepth + ' levels' };
          // what the reset writes over (found.leaves holds only what the index lacks), asked where the file system folds case: scanTree's SPELLED and
          // IN USE, split on both trees as its undo splits it on the target's (namesBothWays); the target's gitlinks where the rewind writes into a
          // folder that holds nothing, and the staged tree's where it empties one (its undo's)
          const rewrites = foldCase ? await namesBothWays(runHere, ['diff-tree', '-r', '-z', '--ignore-submodules=none', '--no-renames', '--name-only', '--diff-filter=M'], tree, sha) : [];
          if (!rewrites) return { ok: false, reason: 'uncaptured_check_failed', detail: 'Git could not list what rewinding would write over, to check how the folder spells it' };
          return foldedTwoRefusal(scan, found.leaves, due, rewrites, function (rel) { return recordsGitlinkUnder(runHere, sha, rel, aheadModes); },
            function (rel) { return recordsGitlinkUnder(runHere, tree, rel, backModes); });
        } }, preWhy);
      if (preWhy.refusal) return preWhy.refusal;
      let preRecorded = false;
      try { preRecorded = !!(pre && pre.created && cp.findById(await loadIndexResilient(aid), pre.id)); }
      catch (e) { failNote('checkpoint.restore.preRestoreIndex', e); }
      // nothing touched: no undo point, no rewind. detail (additive) says which step failed, path-free.
      if (!preRecorded) return { ok: false, reason: 'pre_restore_failed', detail: preWhy.reason || (pre ? 'the undo point could not be added to the restore list' : 'the undo point could not be saved') };
      try {
        const reset = await git(aid, scope, ['reset', '--hard', '-q', sha]);
        if (reset.code !== 0) return { ok: false, reason: 'git_failed', preRestoreId: pre.id };
        // no `clean`: all it could still delete is a file no capture took (WHAT A REWIND REMOVES, above)
        // A REMOVAL RESET COULD NOT DO: a file it was to delete and only warned about is an incomplete rewind, never ok
        const left = due ? await leftByReset(aid, scope, due) : null;
        if (!left) {
          return { ok: false, reason: 'git_failed', preRestoreId: pre.id,
            detail: 'the rewind ran, but Git could not check that the files it was to remove are gone' };
        }
        if (left.count) {
          return { ok: false, reason: 'git_failed', preRestoreId: pre.id, left: left.paths,
            detail: '"' + left.paths[0] + '"' + (left.count > 1 ? ' and ' + (left.count - 1) + ' more file' + (left.count > 2 ? 's' : '') : '')
              + ', which the restore point lacks, could not be removed: is it open in another program?' };
        }
        return Object.assign({ ok: true, preRestoreId: pre.id }, linkFields(scan.links));   // + the links left where they were
      } catch (e) { failNote('checkpoint.restore.git', e); return { ok: false, reason: 'git_failed', preRestoreId: pre.id }; }
    }
    async function restore(agentId, snapshotId) { return (await restoreDetailed(agentId, snapshotId)).ok === true; }

    function withAvailability(aid, index) {
      return cp.toIndex((index && index.snapshots || []).map(function (s) {
        return Object.assign({}, s, { restoreAvailable: !s.scopeId || !!readScope(aid, String(s.scopeId)) });
      }));
    }
    function list(agentId) {
      if (!AID_RE.test(String(agentId || ''))) return cp.toIndex([]);
      const aid = String(agentId);
      return withAvailability(aid, loadIndex(aid));
    }
    // async list that rebuilds from the shadow git commits when the index.json is empty/corrupt but the repo
    // has history — so the "rewind" UI repopulates after an index loss. The route awaits this.
    async function listResilient(agentId) {
      if (!AID_RE.test(String(agentId || ''))) return cp.toIndex([]);
      const aid = String(agentId);
      return withAvailability(aid, await loadIndexResilient(aid));
    }

    /* forgetAttachments(agentId, relPaths) - a deleted chat's attachment files were removed from the workspace; a shadow commit made BEFORE the
       exclude rule may still hold their bytes. When the agent's workspace history holds any of the paths, the repo is replaced by one baseline of
       the current tree (reinitFromCurrentTree: built first, swapped second, the same path the size ceiling takes), so its older rollback points
       are lost - the forget receipt says so. -> { held, reinit }. Idempotent: a repo that holds none is left alone. */
    async function forgetAttachments(agentId, relPaths) {
      if (!AID_RE.test(String(agentId || ''))) return { held: false, reinit: false };
      const aid = String(agentId), scope = { id: '', workTree: defaultWorkTreeFor(aid), prefix: '' };
      const paths = (Array.isArray(relPaths) ? relPaths : []).map(function (p) { return String(p || '').replace(/\\/g, '/'); })
        .filter(function (p) { return p.indexOf('.attachments/') === 0 && p.indexOf('..') < 0 && p.indexOf('\0') < 0; });
      if (!paths.length || !repoExists(aid, scope)) return { held: false, reinit: false };
      // one search per batch: about 600 uploads on one command line pass Windows' limit (spawn ENAMETOOLONG), and a pass that fails here fails again at every retry, so the ledger never settles
      let held = false;
      for (let i = 0; i < paths.length && !held;) {
        const batch = [];
        for (let len = 0; i < paths.length && (!batch.length || len < 6000); i++) { batch.push(paths[i]); len += paths[i].length + 1; }
        const log = await git(aid, scope, ['log', '--all', '-1', '--format=%H', '--'].concat(batch));
        if (!log || log.code !== 0) throw new Error('checkpoint: the shadow history of ' + aid + ' could not be searched');
        held = !!String(log.stdout || '').trim();
      }
      if (!held) return { held: false, reinit: false };
      const reinit = await reinitFromCurrentTree(aid, scope, {}, 'baseline (repo re-init: a deleted session\'s attachment)');
      if (!reinit) throw new Error('checkpoint: the shadow history of ' + aid + ' holds a deleted session\'s attachment and could not be replaced');
      return { held: true, reinit: true };
    }

    return { snapshot: serialized(snapshot), holds: holds, restore: serialized(restore), restoreDetailed: serialized(restoreDetailed), list: list, listResilient: serialized(listResilient), rebuild: serialized(rebuildIndexFromGit), enforceSizeCeiling: serialized(enforceSizeCeiling), forgetAttachments: serialized(forgetAttachments), health: health, isValidId: cp.isValidId };
  }

  return { makeCheckpointStore: makeCheckpointStore };
});
