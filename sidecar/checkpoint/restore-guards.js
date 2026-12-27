/* sidecar/checkpoint/restore-guards.js — restore-conflict, gitlink, symlink, case-folding, and byte-exactness guards.
   Extracted from sidecar/checkpoint-store.js (Wave 2J). Pure ambient-DI: zero direct fs writes, zero ambient time/randomness. */
'use strict';

function createRestoreGuards(ctx) {
  const { pathMod, failNote, readText, winPaths, foldCase, foldPath, ancestorsOf, gitFold,
    holdsNonAscii, readsAsAscii, UNFOLDED_SPECS, SHORT_SPECS, SHORT_NAME_RE, emptyTreeLike,
    exactEntries, gitlinksAbove, looksLikeRepo, treeUnder, nulNames, oddNames, ignoreFiles,
    personalConfig, commitSaysAsItIs } = ctx;
  /* replacedFolders — which of the `asked` folders (folded rel -> the work tree's spelling) the target tree holds as a FILE
     (a blob or a symbolic link) at that very path (probe P8). `reset --hard` deletes such a folder before it writes the
     file, with every file below it and, on Git for Windows, everything behind a junction in it, a `.git` junction and
     one inside a real `.git` folder included (entry.c remove_subtree). exactEntries over `ls-files --with-tree`
     (case-folded where the file system folds case, by Git's fold: a FILE spelled apart from the folder in a letter outside A-Z is
     namesReadApart's to refuse), then `ls-tree` says what the TARGET holds at each, as `--with-tree`
     also lists the index. A gitlink there is not one: Git leaves the folder of a gitlink alone. -> [folded rel] | null */
  async function replacedFolders(runIn, sha, asked) {
    if (!asked.size) return [];
    const recs = await exactEntries(runIn, ['ls-files', '-z', '--with-tree=' + sha], Array.from(asked.values()));
    if (!recs) return null;
    const named = Array.from(new Set(recs.filter(function (p) { return asked.has(foldPath(p)); })));
    const out = [];
    for (let i = 0; i < named.length;) {
      const specs = [];
      for (let len = 0; i < named.length && (!specs.length || len < 6000); i++) { specs.push(':(literal)' + named[i]); len += named[i].length + 12; }
      const r = await runIn(['ls-tree', '-z', sha, '--'].concat(specs));
      if (!r || r.code !== 0 || r.truncated) return null;
      for (const rec of String(r.stdout || '').split('\0')) {
        const tab = rec.indexOf('\t');
        if (tab > 0 && rec.slice(0, tab).split(' ')[1] === 'blob') out.push(foldPath(rec.slice(tab + 1)));
      }
    }
    return out;
  }
  /* repoOnPath — NOTHING IS WRITTEN OR DELETED BELOW A REPOSITORY (undo reviews 2-3). Reset wrote the target's Y/a.txt into
     a clone the shadow index held as a gitlink (nothing stood at that path, so no check refused it), the index then
     tracked plain files below Y, and the undo walked the clone as a plain folder, took its working files (an uncommitted
     edit, a new file) and deleted them with its reset, ok:true; past the walk's budget the undo was refused instead
     (2d1c2fb9 the same). Undo review 3: a write was checked only where its own folder stood on disk, so the target's
     Y/sub/a.txt, with no sub/ in the clone, went in the same way (the clone a gitlink or never captured, at lib/Y, or a
     folder whose `.git` is a link to a repository), and its undo was refused (2d1c2fb9: the undo deleted the clone's
     files). Git's own reading decides, on the two trees, for every path the reset writes or deletes, whatever folders it
     makes on the way: refused, before the commit, when the reset
       writes a path below a folder the staged tree (the index now: the capture just staged it) records as a gitlink (an
         embedded repository, or one whose `.git` went away: `add -A` keeps that gitlink and never takes the files in it)
         or the walk found embedded, or below a folder holding a `.git` of any kind (the walk's gitHolders, on disk, up to
         the first folder of the path that is not there) that the staged tree holds no folder at;
       deletes a path below a folder the target records as a gitlink, or below a folder holding a `.git` that the target
         holds no folder at.
     The undo's writes are the rewind's deletions and its deletions the rewind's writes, on the same folders, the staged
     tree and the target trading places, so the undo of a rewind that passed passes this check too. A file the reset
     changes in place is neither (the index tracks it: Git reads that folder as a plain one, and the undo row holds the
     file). A gitlink the reset itself adds or drops is gitlinkOverFiles' to check.
       -> { path, repo, verb } | null | false (Git failed, or a folder could not be listed) */
  async function repoOnPath(runIn, scan, tree, sha, writes, removes) {
    const nested = new Set(scan.nestedDirs.map(foldPath));
    // folded parent folder -> one path below it, whether or not that folder is there now: a write into a folder the
    // reset makes is checked too (undo review 3: the target's Y/sub/a.txt, Y/sub absent in a clone at Y, was skipped,
    // written into the clone, and its undo was refused)
    const byParent = function (paths) {
      const out = new Map();
      for (const p of paths) {
        const i = String(p).lastIndexOf('/'), k = i > 0 ? foldPath(p.slice(0, i)) : '';
        if (k && !out.has(k)) out.set(k, String(p));
      }
      return out;
    };
    const holders = async function (byDir) {           // a folder holding a `.git` on disk (spelled) -> a path below it
      const out = new Map();
      for (const p of byDir.values()) {
        for (const h of await scan.gitHolders(p.slice(0, p.lastIndexOf('/')))) if (!out.has(h)) out.set(h, p);
        if (scan.refusal()) return null;
      }
      return out;
    };
    const w = byParent(writes);
    if (w.size) {
      const linked = await gitlinksAbove(runIn, Array.from(w.values()).map(function (p) { return { path: p }; }));
      if (!linked) return false;
      const gl = new Set(linked);
      for (const p of w.values()) {
        const repo = ancestorsOf(p).find(function (a) { return gl.has(foldPath(a)) || nested.has(foldPath(a)); });
        if (repo) return { path: p, repo: repo, verb: 'write' };
      }
      const hw = await holders(w);
      const kinds = hw && hw.size ? await targetKinds(runIn, tree, Array.from(hw.keys())) : new Map();
      if (!hw || !kinds) return false;
      for (const [h, p] of hw) if (kinds.get(foldPath(h)) !== 'tree') return { path: p, repo: h, verb: 'write' };
    }
    const r = byParent(removes);
    if (r.size) {
      const above = new Set();
      for (const p of r.values()) for (const a of ancestorsOf(p)) above.add(foldPath(a));
      const hr = await holders(r);
      if (!hr) return false;
      // a folder the reset turns into a gitlink is one of its writes (the target's path the index lacks)
      const asked = Array.from(hr.keys()).concat(writes.filter(function (p) { return above.has(foldPath(p)); }));
      const kinds = asked.length ? await targetKinds(runIn, sha, asked) : new Map();
      if (!kinds) return false;
      for (const p of r.values()) {
        const repo = ancestorsOf(p).find(function (a) { return kinds.get(foldPath(a)) === 'commit'; });
        if (repo) return { path: p, repo: repo, verb: 'delete' };
      }
      for (const [h, p] of hr) if (kinds.get(foldPath(h)) !== 'tree') return { path: p, repo: h, verb: 'delete' };
    }
    return null;
  }
  function repoRefusal(at) {
    return { ok: false, reason: 'uncaptured_in_path', paths: [{ path: at.path, folder: at.repo }],
      detail: '"' + at.repo + '" is an embedded Git repository (it holds a .git, or Git records it as one), and rewinding would '
        + at.verb + ' "' + at.path + '" inside it, which its undo could not give back as it is. Nothing was changed; move "'
        + at.repo + '" aside, then rewind again' };
  }
  /* gitlinkOverFiles — A GITLINK THE RESET ADDS OR DROPS OVER A FOLDER OF FILES (undo review 3). Git records an embedded
     repository as one gitlink and never reads inside it: no capture takes its files and no reset writes or deletes them,
     while Git reads the folder as a repository on both sides. A reset that drops a gitlink (the staged tree records one,
     the target nothing) or adds one (the target records one where the staged tree holds nothing: an ignored folder) leaves
     the folder as it is, and its undo, under the other index, reads that folder again:
       a clone the person vendored (its .git deleted: `add -A` keeps the gitlink and takes none of its files) was a plain
         folder to the undo, whose capture took its files and whose reset would have deleted them (2d1c2fb9 did, ok:true;
         repoOnPath refused that undo, the rewind's preRestoreId stranded);
       a linked worktree, or a folder whose `.git` is a link to a repository (one gitlink to `add -A`, a plain folder to
         looksLikeRepo), was skipped by the rewind's walk only because its index named the gitlink, so the undo's walk
         entered it whole, past the count its rewind took (afterReset): link_check_failed, stranded (2d1c2fb9 the same).
     So a rewind is refused, before its commit, when its reset adds or drops a gitlink at a folder that holds anything and
     no `.git` looksLikeRepo takes for a repository. One that is empty or not there goes ahead, and so does a clone:
     looksLikeRepo is stricter than Git, so Git records it as one gitlink on both sides, and both walks skip it (where a
     FILE stands, at that path or above it, the gitlink is refused instead: gitlinkOverFile). Erring toward refusal: a
     worktree or an ignored folder of files that would have round-tripped is refused too (the lane test header's
     DEFERRED).
       -> { path, adds } | null | false (Git failed, or a folder could not be listed) */
  async function gitlinkOverFiles(runIn, scan, workTree, tree, sha, writes, removes) {
    // the paths the reset drops from the staged tree, then those it adds from the target: each that is a folder now
    for (const [paths, treeish, adds] of [[removes, tree, false], [writes, sha, true]]) {
      const dirs = new Map();                           // folded path -> { spelled: as that tree spells it, rel: on disk }
      for (const p of paths) {
        const at = await scan.entryAt(p);
        if (scan.refusal()) return false;
        if (at && at.kind === 'dir' && !dirs.has(foldPath(p))) dirs.set(foldPath(p), { spelled: String(p), rel: at.rel });
      }
      if (!dirs.size) continue;
      const kinds = await targetKinds(runIn, treeish, Array.from(dirs.values()).map(function (d) { return d.spelled; }));
      if (!kinds) return false;
      for (const [k, d] of dirs) {
        if (kinds.get(k) !== 'commit') continue;
        // a clone first, with no listing: the undo asks the same of the same folder, and lists none the rewind's count
        // (afterReset) left out
        if (await looksLikeRepo(pathMod.join(workTree, d.rel, '.git'))) continue;
        const held = await scan.contents(d.rel);
        if (scan.refusal()) return false;
        if (held && held.count) return { path: d.rel, adds: adds };
      }
    }
    return null;
  }
  function gitlinkRefusal(at) {
    return { ok: false, reason: 'uncaptured_in_path', paths: [{ path: at.path, folder: at.path }],
      detail: at.adds
        ? '"' + at.path + '" holds files but no repository the checkpoint can read (its .git is gone, is a link, or is a linked worktree\'s), and rewinding would record it as an embedded Git repository (a gitlink), which its undo could not give back as it is. Nothing was changed; move "'
          + at.path + '" aside, then rewind again'
        : '"' + at.path + '" is recorded as an embedded Git repository (a gitlink) but holds no repository the checkpoint can read (its .git is gone, is a link, or is a linked worktree\'s), and rewinding would drop that record and leave its files a plain folder, which its undo could not give back as it is. Nothing was changed; move "'
          + at.path + '" aside, then rewind again' };
  }
  /* gitlinkOverFile — NOR IS A GITLINK RECORDED WHERE A FILE STANDS (undo review 4). The target records an embedded
     repository at a path where a FILE stands now (a clone the person deleted and wrote a file in its place), or below a
     folder the reset makes over a FILE (the target's v/ holding a clone at v/sub, where the file v is now). Git writes
     the gitlink as an empty folder, so the rewind went ahead, ok:true. Its undo, a rewind to the row that holds the
     file, must delete that folder again, and its own check of what that deletes (restoreUncapturedConflicts: a gitlink
     its index, the target's, records at or below a folder its row holds as a FILE counts as an embedded repository)
     refused it on every try (uncaptured_in_path): the file and the edits since the last capture were left in the undo
     row only (2d1c2fb9 the same; trunk d5024f5a had no such check and undid it). So the rewind is refused here, before
     its commit, as that check with the two trees trading places, on what restoreUncapturedConflicts found where the
     reset writes (the walk's listings, case-folded where the file system folds case): the target's record at each path
     it writes where a FILE stands (fileLeaves), and at or below each folder it makes over a FILE (fileDirs: the records
     the undo's gitlinksAtOrBelow lists of the same tree). Both by treeUnder: a batch that passes the runner's output
     limit is asked in halves, down to one path, and no folder's entry list above them is read (undo review 1's R2), so
     the rewind never needs a listing its undo would not take. A gitlink where nothing stands goes ahead (its undo
     deletes the empty folder, as Git drops a gitlink), and one at a folder is gitlinkOverFiles' to check.
       -> { path: the gitlink, file: the file's on-disk path } | null | false (Git could not list them) */
  async function gitlinkOverFile(runIn, sha, fileLeaves, fileDirs) {
    if (!fileLeaves.length && !fileDirs.length) return null;
    const recs = await treeUnder(runIn, sha, fileLeaves.map(function (l) { return l.leaf; }).concat(fileDirs.map(function (d) { return d.dir; })), true);
    if (!recs) return false;
    for (const rec of recs) {
      if (rec.slice(0, 7) !== '160000 ') continue;
      const p = rec.slice(rec.indexOf('\t') + 1), f = foldPath(p);
      const at = fileLeaves.find(function (l) { return foldPath(l.leaf) === f; })
        || fileDirs.find(function (d) { return f.indexOf(foldPath(d.dir) + '/') === 0; });
      if (at) return { path: p, file: at.file };
    }
    return null;
  }
  function gitlinkFileRefusal(at) {
    const same = foldPath(at.path) === foldPath(at.file);
    return { ok: false, reason: 'uncaptured_in_path', paths: [{ path: at.path, folder: at.file }],
      detail: '"' + at.file + '" is a file now, and the restore point records an embedded Git repository (a gitlink) '
        + (same ? 'at that path: rewinding would replace the file with that repository\'s empty folder'
          : 'at "' + at.path + '", inside the folder it holds there: rewinding would replace the file with that folder')
        + ', which its undo could not turn back into the file. Nothing was changed; move "' + at.file + '" aside, then rewind again' };
  }
  // the kind of entry ('blob', 'commit' for a gitlink, 'tree') the target holds at each of these paths, spelled as the
  // target spells them (ls-tree, literal pathspecs, chunked) -> Map(folded path -> kind) | null
  async function targetKinds(runIn, sha, paths) {
    const exact = await entryKinds(runIn, sha, paths);
    if (!exact) return null;
    const out = new Map();
    for (const [p, kind] of exact) out.set(foldPath(p), kind);
    return out;
  }
  // the same, keyed by the tree's own spelling -> Map(path -> kind) | null
  async function entryKinds(runIn, tree, paths) {
    const out = new Map(), named = Array.from(new Set(paths));
    for (let i = 0; i < named.length;) {
      const specs = [];
      for (let len = 0; i < named.length && (!specs.length || len < 6000); i++) { specs.push(':(literal)' + named[i]); len += named[i].length + 12; }
      const r = await runIn(['ls-tree', '-z', tree, '--'].concat(specs));
      if (!r || r.code !== 0 || r.truncated) return null;
      for (const rec of String(r.stdout || '').split('\0')) {
        const tab = rec.indexOf('\t');
        if (tab > 0) out.set(rec.slice(tab + 1), rec.slice(0, tab).split(' ')[1]);
      }
    }
    return out;
  }
  // whether the tree records a gitlink (mode 160000) at or below rel, as the tree spells rel ('' its whole tree): `ls-tree -r`, a literal
  // pathspec, each record's mode alone where Git knows --format (2.36), else every record (scanTree's caseRefusal, EMPTY: undo review 10).
  // One listing, never split: past the runner's output limit (about a million modes at 8 MB) it is no answer, and that rewind is refused.
  // modes: what linkRecords saw of this tree's modes; where every one of them was listed and none is a gitlink, no listing below says
  // otherwise, so none is taken (undo review 11)
  //   -> bool | null (Git failed, or the listing was cut off: no answer)
  async function recordsGitlinkUnder(runIn, tree, rel, modesSeen) {
    if (modesSeen && modesSeen.gitlinks === false) return false;
    const spec = rel ? ['--', ':(literal)' + rel] : [];
    const modes = await runIn(['ls-tree', '-r', '-z', '--format=%(objectmode)', tree].concat(spec));
    if (modes && modes.code === 0 && !modes.truncated) return String(modes.stdout || '').split('\0').indexOf('160000') >= 0;
    const recs = await runIn(['ls-tree', '-r', '-z', tree].concat(spec));
    if (!recs || recs.code !== 0 || recs.truncated) return null;
    return String(recs.stdout || '').split('\0').some(function (rec) { return rec.slice(0, 7) === '160000 '; });
  }
  /* linkRecords — the paths the tree `tree` records as a SYMBOLIC LINK (mode 120000), as it spells them: none, or at least
     one of them (undo review 5). This lane's captures record no link the walk finds (prepareCapture leaves those out), but
     a capture before it (trunk d5024f5a's `add -A`) could record one, and where Git writes a link as a plain file
     (core.symlinks false, Windows' usual) the shadow index keeps that record for the plain file standing there, so every
     capture after it records it too.
     First every record's mode alone (`ls-tree -r --format=%(objectmode)`: seven bytes an entry, about a million entries
     under the runner's 8 MB), the usual answer, none; where it shows one, the same with each path, to name it; where
     that listing is cut off before one, or Git is older than 2.36 (no --format), every record of the tree, from its
     root's entries down (treeUnder: a command line at a time, a batch past the limit in halves). A listing cut off is
     never read as "none". So on such a Git, or past about a million records, a rewind to or from a tree holding a folder
     whose own entry list passes the limit is refused (link_check_failed), whether or not it touches that folder.
     seen.gitlinks: whether that first listing, whole, holds a gitlink (mode 160000), null when it was cut off or failed
     (recordsGitlinkUnder).
       -> string[] | null (Git failed, or one folder's own entry list passed the output limit: namesIn's NOT COVERED) */
  async function linkRecords(runIn, tree, seen) {
    const modes = await runIn(['ls-tree', '-r', '-z', '--format=%(objectmode)', tree]);
    const whole = !!(modes && modes.code === 0 && !modes.truncated), each = whole ? String(modes.stdout || '').split('\0') : null;
    if (seen) seen.gitlinks = whole ? each.indexOf('160000') >= 0 : null;
    if (whole && each.indexOf('120000') < 0) return [];
    const named = await runIn(['ls-tree', '-r', '-z', '--format=%(objectmode)%x09%(path)', tree]);
    if (named && (named.code === 0 || named.truncated)) {
      const recs = String(named.stdout || '').split('\0');
      recs.pop();                                       // '' after the last NUL, or a record the output limit cut off
      const found = recs.filter(function (rec) { return rec.slice(0, 7) === '120000\t'; }).map(function (rec) { return rec.slice(7); });
      if (found.length || (named.code === 0 && !named.truncated)) return found;
    }
    const top = await runIn(['ls-tree', '-z', '--name-only', tree]);
    if (!top || top.code !== 0 || top.truncated) return null;
    const all = await treeUnder(runIn, tree, nulNames(top), true);
    if (!all) return null;
    return all.filter(function (rec) { return rec.slice(0, 7) === '120000 '; }).map(function (rec) { return rec.slice(rec.indexOf('\t') + 1); });
  }
  /* symlinkRefusal — A REWIND RUNS ONLY BETWEEN TREES THAT RECORD NO SYMBOLIC LINK (undo review 5). Where Git makes links
     (core.symlinks, POSIX's default) `reset --hard` writes a link the target records as a real symbolic link, and no
     check of the rewind looked at what the target records: it completed, and its undo's link check
     (restoreLinkConflicts) took the new link for one of the person's own, at a path its index (the target's) holds, and
     refused on every try (link_in_path): the files the link replaced and the edits since the last capture were left in
     the undo row only (2d1c2fb9 the same; trunk d5024f5a, with no link check, undid it). Refusing only where the reset
     writes such a record is not enough: whether Git writes it as a link, and whether a capture keeps the record for a
     plain file, turn on core.symlinks, which a person can change between a rewind and its undo (turned on, the undo's
     capture records that plain file as a file, and its own check, the target's link where it writes, refuses it). So
     a rewind is refused, before its commit, when the target records a link anywhere (ahead), or the tree its capture
     staged does (the undo row: an older capture's record kept for a plain file); its undo, between the same two trees,
     then meets none, whatever Git makes of a link. Erring toward refusal: where Git writes links as plain files many
     would round-trip (the lane test header's DEFERRED). */
  function symlinkRefusal(paths, ahead) {
    const p = paths[0];
    return { ok: false, reason: 'link_in_path', links: paths.slice(0, 8).map(function (x) { return { path: x, link: x }; }),
      detail: ahead
        ? '"' + p + '" is a symbolic link in the restore point (a capture older than the checkpoint\'s link check recorded it): rewinding to it could make that link, which its undo would take for a link of your own and refuse to remove. Nothing was changed; a rewind to a restore point that records a symbolic link is refused'
        : '"' + p + '" is recorded as a symbolic link in the files rewinding would save as its undo (a capture older than the checkpoint\'s link check recorded it, and the file there now keeps that record): its undo could make that link, which a later rewind would take for a link of your own. Nothing was changed; move "'
          + p + '" aside, then rewind again' };
  }
  /* namesReadApart — NAMES GIT AND THE FILE SYSTEM READ APART (undo review 7): refused before the commit, so no rewind goes ahead
     on what a lookup by Git's fold or by the walk's answered for another spelling. Asked once, of what the two trees hold (the staged
     index with `--with-tree`, the same pair its undo asks of, so what passes here passes there) and of what stands on disk:
     a path holding a letter outside ASCII. Git's fold (A-Z alone) and the file system's (NTFS's on this volume: THE FOLD, above: none onto an
     ASCII letter) differ only there. The lookups by Git's
     fold missed a tracked Uebung/x.txt (U-umlaut) at a junction uebung (u-umlaut): a rewind and its undo wrote and deleted
     through it, ok:true, and replaced a folder holding a junction with a FILE in the other case, emptying the junction's
     target (ab10c33a the same; trunk d5024f5a, with no link check, lost more, in ASCII too). A respelled file answered
     git_failed from both calls, every byte in place (since efe05441, status only; trunk d5024f5a answered ok). Refused: two spellings of one name in the two trees (a capture of a folder respelled so keeps the index's and adds
     the disk's; the reset writes one file twice), and a name the disk spells another way than a tree (scanTree's
     spelledApart). So the undo meets each name in the one spelling, whatever the reset leaves. Moving it aside and capturing
     again clears the index. Two names the fold alone reads as one, NTFS two, are refused the same way, so a rewind never leaves two such names
     standing for its undo to refuse (foldedTwoRefusal). A NAME THE FOLD READS AS ALL ASCII (readsAsAscii, the Kelvin sign) has no such list to meet its twin in: with T holding
     k and the undo row its Kelvin twin, the rewind went ahead and its undo was refused on every try, its row holding the only copy (2caa2665 the same). So a rewind to or
     from a tree that records one is refused, whatever stands there.
     WINDOWS SHORT NAMES (where the file system is Windows'). A long name has a second one, LINKED~1, which a path spelled that
     way reaches, while the walk's listings and Git know the long name alone: T's LINKED~1/x.txt was written through a
     junction, T's LONGNA~1.TXT over an ignored file. Asking the file system what such a name reaches now is no answer: the undo
     row's literal LONGNA~1.TXT is deleted by the reset, the target's long name takes that short name, and the undo's check would
     refuse its own row on every try (and leftByReset found the literal name still there). So a rewind to or from a tree
     that records any component of that shape (SHORT_NAME_RE) is refused, whatever stands there now: neither way ever writes
     through one. A literal folder of that name is refused too (the lane test header's DEFERRED).
     Git's list holds such names alone, so it is as long as they are; past the runner's output limit the rewind is refused
     (at 8 MB, about 100k such paths; the lane test header's DEFERRED).
       -> null | { ok:false, reason:'uncaptured_check_failed', detail } */
  async function namesReadApart(runIn, scan, sha) {
    if (!foldCase) return null;
    const refused = function (detail) { return { ok: false, reason: 'uncaptured_check_failed', detail: detail }; };
    const oneName = function (a, b) {
      return refused('"' + (a || b) + '" and ' + (a ? '"' + b + '"' : 'what the file system reads under that name') + ' are spelled apart in a letter outside A-Z, which Git reads as two names and the file system may read as one, so rewinding could write or delete through the other spelling, which its undo could not give back as it is. Nothing was changed; move "'
        + (a || b) + '" aside, then rewind again');
    };
    const names = await oddNames(runIn, winPaths ? UNFOLDED_SPECS.concat(SHORT_SPECS) : UNFOLDED_SPECS, sha);
    if (!names) return refused('Git could not list the names holding a letter outside A-Z' + (winPaths ? ' or spelled like a Windows short name' : '') + ', to check how the file system reads them. Nothing was changed');
    const spelled = new Map();                          // folded path -> the spelling seen first
    for (const p of names) {
      for (const q of ancestorsOf(p).concat([p])) {
        if (winPaths && SHORT_NAME_RE.test(q.slice(q.lastIndexOf('/') + 1))) {
          return refused('"' + q + '" is spelled like a Windows short name, the second name Windows gives a long-named file or folder, so Git could write or delete through it whatever it names now, which an undo could not give back. Nothing was changed; a rewind to or from a restore point holding such a name is refused. If it stands in your folder, rename it, then rewind again');
        }
        if (!holdsNonAscii(q)) continue;
        if (readsAsAscii(q.slice(q.lastIndexOf('/') + 1))) {
          return refused('"' + q + '" holds a letter outside A-Z that the checks of a rewind read as a plain one (the Kelvin sign, as k), so rewinding could write or delete under the other spelling, which its undo could not give back as it is. Nothing was changed; a rewind to or from a restore point holding such a name is refused. If it stands in your folder, rename it, then rewind again');
        }
        const k = foldPath(q), first = spelled.get(k);
        if (first === undefined) spelled.set(k, q);
        else if (first !== q && gitFold(first) !== gitFold(q)) return oneName(first, q);
      }
    }
    for (const p of names) {
      if (!holdsNonAscii(p)) continue;
      const at = await scan.spelledApart(p);
      if (scan.refusal()) return refused('the folder could not be checked, because ' + scan.refusal());
      if (at) return oneName(at.have, at.want);
    }
    return null;
  }
  /* foldedTwoRefusal — the other half of THE FOLD (above): two entries of one folder foldName reads as one and Git's fold as two. The file
     system holds both, so it reads them apart, and every map here keeps one spelling per fold: T's FILE in the Angstrom sign, beside a folder
     a-ring, replaced a folder of that spelling holding a junction, whose target it emptied, ok:true (undo review 8). And an entry that reads as all ASCII (readsAsAscii): T's
     k/x.txt, with the ignored folder in the Kelvin sign standing, went ahead through a lookup that read the one as the other, and its undo, the two side by side, was
     refused on every try. Asked last of a rewind's checks, when every listing they took is in, those its undo will take among them
     (scanTree's afterReset); what a tree holds was asked of namesReadApart, so a rewind that passes never makes such a pair for its undo to meet.
     CASE APART (undo reviews 9, 10). In a folder that reads case apart (a folder WSL made, or one fsutil marked) Git's core.ignorecase reads two names in
     A-Z case apart as one and it opens `.gitignore` by its exact name, while the walk read a `.GITIGNORE` there as Git's: the target's kept the
     person's untracked cs/build out of the capture, the undo's walk entered it, and the undo's reset deleted it, ok:true on both calls (since
     c8e20497). Beside a captured cs/a.txt the person's cs/A.txt was in no row, and its bytes were stored at the twin's length (Git for Windows'
     fscache), each rewind ok:true. Such twins refuse a rewind as any pair does, before its capture's `add` (and skip a capture: prepareCapture), wherever the walk and the checks
     listed them but inside an embedded repository or a `.git` folder (undo review 10: past eight pairs at the top of a clone no pair was seen), and so
     do, in scanTree's caseRefusal: every such folder the checks list, unless the reset deletes all it holds, each spelled as it stands at every
     component, and writes nothing at or below it (undo review 10: a folder respelled since the last capture held what the reset was to delete there,
     and the rewind answered ok with it standing); a folder whose entries the reset changes that holds only names with no letter A-Z, which no name can
     ask, unless the reset empties it (undo review 10: a FILE there the reset made a folder of took that folder's case, and its undo, writing the FILE
     back, could not empty it); a folder that holds nothing, which the reset writes into, unless its undo empties it as it was written and asks the
     folder above it on both sides (undo review 10: a gitlink's empty folder in it, or the folder above holding besides it only names with no letter
     A-Z, stranded the undo); a reset that leaves the root holding nothing and drops a gitlink; and a rewind that leaves a folder holding only names
     with no letter A-Z where it held one with one, or the other way round: its undo would ask that folder on the other side.
     WHAT GIT LEAVES (undo review 11). Git leaves a file another program holds open (it warns, and leftByReset answers git_failed with the undo row) and a
     folder that is another program's working folder or read-only (Git for Windows' rmdir clears no attribute; the rewind answers ok, that folder standing
     empty); no capture records an empty folder, so its undo deletes or drops what a reset wrote where one stood, and no folder comes back; and Git keeps the
     spelling a path first had. Each rule above that rests on Git removing a folder, or on a tree spelling a name as the disk does, refused the undo of a rewind
     that completed, or of one left incomplete, on every try: a folder the reset emptied, left holding some of its names, which no name asked or which held a
     letter on one side only (UNASKED, LETTERS), or, reading case apart, any (CASE APART's exception); left holding nothing, for its undo to write into through
     another spelling or with a gitlink's empty folder (EMPTY); an empty folder where the reset wrote a FILE or a gitlink, or two empty folders it wrote into
     beside names with no letter, whose undo left the folder above holding only those (LETTERS, ROOT LEFT EMPTY); and a rewind Git stopped partway: where it
     writes a FILE at a folder or makes a folder of a FILE and cannot, it does not warn but stops (entry.c remove_subtree, create_directories), every deletion done
     and the writes after that path not, so a folder lost its lettered name and never got the one to come. So, in scanTree's caseRefusal: PARTIAL and STANDING, on
     every folder that must go; AT and U, on every folder that holds no file; ITS UNDO'S OWN, every folder the reset makes or fills from nothing asked as its undo
     asks it, so each rule refuses the rewind that would make its undo meet it; SPELLED and TWO SPELLINGS, so every path in play has one spelling, the disk's;
     and HELD and STOPS, where a folder that reads case apart must go, or where Git would stop, asked of the file system as late as the checks go: a program that
     opens one of them after that is not seen (the lane test header's DEFERRED). IN USE (undo review 12): Git leaves a file it cannot delete and stops at one it
     cannot write over, its index unwritten, and the undo of either, the hold gone, met a file the target's rules ignore, or a spelling its index did not hold,
     on every try; so every file the reset deletes or writes over is asked the same way, a program running from it too (inUse). Twins found before the capture
     refuse it before its `add` (prepareCapture); those only these checks list, here. writes: the paths the reset writes that the index lacks (found.leaves); removes:
     those it deletes (removedByReset); rewrites: those it writes over; gitlinkUnder(rel) and gitlinkBack(rel): whether the target, and the tree the capture
     staged (its undo's target), record a gitlink at or below rel ('' the whole tree), null when Git could not say.
       -> null | { ok:false, reason:'uncaptured_check_failed' | 'link_check_failed', detail } */
  // two names Git reads as one, side by side (scanTree's caseTwins): a rewind's refusal, before its capture's `add` (prepareCapture) or after it
  // where only a listing of these checks found them (foldedTwoRefusal)
  function twinsRefusal(twins) {
    return { ok: false, reason: 'uncaptured_check_failed', detail: '"' + twins.first + '" and "' + twins.second + '" stand side by side in a folder that reads case apart, and Git reads them as one name, so it could take, write or delete one of them as the other, which its undo could not give back as it is. Nothing was changed; move one of them aside, then rewind again' };
  }
  async function foldedTwoRefusal(scan, writes, removes, rewrites, gitlinkUnder, gitlinkBack) {
    if (!foldCase) return null;
    const twins = scan.caseTwins();
    if (twins) return twinsRefusal(twins);
    const two = scan.foldedTwo();
    if (two) {
      return { ok: false, reason: 'uncaptured_check_failed', detail: two.second
        ? '"' + two.first + '" and "' + two.second + '" stand side by side, spelled apart in a letter outside A-Z that the checks of a rewind read as one name, so they could not tell which one Git would write or delete. Nothing was changed; move one of them aside, then rewind again'
        : '"' + two.first + '" holds a letter outside A-Z that the checks of a rewind read as a plain one (the Kelvin sign, as k), so they could not tell it from the same name in a plain k. Nothing was changed; move it aside, then rewind again' };
    }
    const cs = await scan.caseRefusal(writes, removes, { rewrites: rewrites, gitlinkUnder: gitlinkUnder, gitlinkBack: gitlinkBack });
    if (scan.refusal()) return { ok: false, reason: 'link_check_failed', detail: 'the folder could not be checked, because ' + scan.refusal() };
    if (!cs) return null;
    const dir = cs.dir || '.';
    const unasked = 'so the checks could not ask whether it reads names in another case apart (a case-sensitive folder, as WSL makes one and fsutil marks one)';
    const refused = function (detail) { return { ok: false, reason: 'uncaptured_check_failed', detail: detail }; };
    const leftBy = '(a file another program holds open, another program\'s working folder, a read-only folder)';
    if (cs.why === 'unasked') {
      return refused('"' + dir + '" holds only names with no letter A-Z, ' + unasked + ', and rewinding would add, delete or replace a name there, which its undo could not ask either. Nothing was changed; move what it holds aside, then rewind again');
    }
    if (cs.why === 'partial') {
      return refused(cs.undo
        ? '"' + cs.name + '" has no letter A-Z in its name, and rewinding would leave it beside another name in "' + dir + '", a folder it makes or fills where it holds nothing, which its undo would empty: were Git to leave something in that folder then ' + leftBy + ', the undo of that undo, writing the rest back beside it, could not ask whether the folder reads names in another case apart, so that undo is refused as this rewind is refused such a folder. Nothing was changed; a rewind that makes such a folder is refused so'
        : '"' + cs.name + '" has no letter A-Z in its name, and rewinding would empty "' + dir + '", which holds it: were Git to leave something in that folder ' + leftBy + ', its undo, writing the rest back beside it, could not ask whether the folder reads names in another case apart (a case-sensitive folder, as WSL makes one and fsutil marks one), and would be refused on every try. Nothing was changed; move what it holds aside, then rewind again');
    }
    if (cs.why === 'spelled') {
      return refused('"' + dir + '" is spelled "' + cs.want + '" in ' + (cs.back ? 'what rewinding would save as its undo' : 'the restore point') + ', and Git goes by that spelling, so its undo could not give it back as it stands. Nothing was changed; rename it as "' + cs.want + '", or move it aside, then rewind again');
    }
    if (cs.why === 'standing') {
      return refused(cs.detail === 'gitlink'
        ? 'rewinding would remove "' + dir + '", where what it would save as its undo records an embedded repository (a gitlink): were Git to leave that folder standing (another program\'s working folder, or a read-only one), holding nothing, its undo would write that repository into it, which it refuses. Nothing was changed; remove the repository\'s empty folder there, then rewind again'
        : 'Git could not list what the files rewinding would remove' + (cs.dir ? ' from "' + dir + '"' : '') + ' hold, to check them for an embedded repository its undo could write into a folder that holds nothing. Nothing was changed');
    }
    if (cs.why === 'made') {
      return refused(cs.detail === 'unlisted'
        ? 'Git could not list what the restore point holds in "' + dir + '", a folder rewinding would make or fill, to check it for an embedded repository. Nothing was changed'
        : '"' + dir + '", a folder rewinding would make or fill where it holds nothing, would hold an embedded repository\'s empty folder (a gitlink in the restore point), and its undo, emptying that folder, is refused as this rewind is refused such a folder: were Git to leave it standing, the undo of that undo would record the repository in a folder that holds nothing. Nothing was changed; a rewind that makes such a folder is refused so');
    }
    if (cs.why === 'twins') {
      return refused('"' + cs.name + '" and "' + cs.other + '" are one name to Git, spelled two ways in what rewinding would write, so its undo could not delete them as they are spelled. Nothing was changed');
    }
    if (cs.why === 'held') {
      return refused('"' + cs.name + '" is in use (open in another program, a program running from it, another program\'s working folder, or read-only), in "' + dir + '", a folder that reads names in another case apart that rewinding would empty: Git could not remove it, and that folder would stand, reading so, for its undo to refuse on every try. Nothing was changed; close it in that program, or clear its read-only attribute, then rewind again');
    }
    if (cs.why === 'stops') {
      return refused('"' + cs.name + '" is in use (open in another program, a program running from it, another program\'s working folder, or read-only), and rewinding would replace ' + (cs.name === dir ? 'it' : '"' + dir + '", which holds it,') + ' with what the restore point holds there: Git could not, and would stop there with the rest of the rewind not done, for its undo to refuse. Nothing was changed; close it in that program, or clear its read-only attribute, then rewind again');
    }
    if (cs.why === 'inuse') {
      return refused('"' + cs.name + '" is in use (open in another program, a program running from it, or a read-only program file), and rewinding would ' + (cs.over
        ? 'write over it: Git could not, and would stop there with the rest of the rewind not done'
        : 'delete it: Git could not, and would leave it there with the rewind not complete') + ', which its undo may not give back as it is. Nothing was changed; close it in that program, or clear its read-only attribute, then rewind again');
    }
    if (cs.why === 'empty' && cs.detail === 'unlisted') {
      return refused(cs.at
        ? 'Git could not list what the restore point holds, to check it for an embedded repository its undo would drop where "' + dir + '", a folder that holds no file, stands. Nothing was changed'
        : 'Git could not list what the restore point holds in "' + dir + '", a folder that holds nothing, to check it for an embedded repository. Nothing was changed');
    }
    if (cs.why === 'empty' && cs.at) {
      const how = cs.detail === 'parent' ? ' while the folder above it, "' + (cs.name || '.') + '", holds no other name with a letter A-Z'
        : ' while every folder above it holds nothing else, and the restore point records an embedded repository (a gitlink) its undo would drop there';
      return refused('"' + dir + '" holds no file, ' + unasked + ', and rewinding would write a file or an embedded repository where it stands' + how + ', which its undo, deleting what it wrote there, could not give back as it is. Nothing was changed; remove that folder, then rewind again');
    }
    if (cs.why === 'empty') {
      const how = cs.detail === 'parent' ? 'while the folder above it, "' + (cs.name || '.') + '", holds no other name with a letter A-Z'
        : cs.whole ? 'while every folder above it holds nothing else, and the restore point records an embedded repository (a gitlink) that its undo would drop there, leaving the root holding nothing'
          : 'an embedded repository\'s empty folder (a gitlink in the restore point)';
      return refused('"' + dir + '" holds nothing, ' + unasked + ', and rewinding would write into it ' + how + ', which its undo could not give back as it is. Nothing was changed; '
        + (cs.dir ? 'remove that empty folder, then rewind again' : 'a rewind into a folder that holds nothing is refused so'));
    }
    if (cs.why === 'rootEmpty') {
      return { ok: false, reason: 'uncaptured_check_failed', detail: 'rewinding would leave the folder holding nothing and drop the embedded repository "' + cs.name + '" (a gitlink), and its undo, recording that repository in a folder that holds nothing, could not ask whether that folder reads names in another case apart. Nothing was changed; a rewind that leaves the folder holding nothing is refused so' };
    }
    return { ok: false, reason: 'uncaptured_check_failed', detail: cs.why === 'apart'
      ? '"' + dir + '" reads names in another case apart ("' + cs.name + '" is there and "' + cs.flipped + '" is not: a case-sensitive folder, as WSL makes one and fsutil marks one), and Git reads two such names as one and a .gitignore only by its exact name there, so rewinding could miss, write or delete a file there that its undo could not give back as it is. Nothing was changed; make that folder case-insensitive again (fsutil.exe file setCaseSensitiveInfo "<folder>" disable) or move it aside, then rewind again'
      : '"' + dir + '" holds names with no letter A-Z on one side of this rewind and a name with one on the other, so the checks could not ask whether it reads names in another case apart, which its undo would ask. Nothing was changed; move what it holds aside, then rewind again' };
  }
  /* storedAsItIsRefusal — A ROW AN OLDER STORE WROTE (undo review 8). The pin (pinAttributes) stops every conversion on the way out as well
     as on the way in. A row captured before it, under a .gitattributes or the person's attributes file, holds the converted blob, and only
     the conversion gave the person's bytes back: rewound through the pin, a Git LFS file came back as its pointer text, a CRLF file with
     LF, a UTF-16 file as UTF-8, ok:true. So every commit since says so in its message (STORED_AS_IT_IS), and a rewind to one that does
     not is refused where a conversion could have changed what it stored: a .gitattributes it holds, or one the walk or the link check listed on disk (an
     ignored one is in no tree; a tracked file's folders are all listed by then), with a line that names text, eol, crlf, ident, filter or working-tree-encoding, any value, not unset by
     - or !; core.attributesFile set; such a line in the file Git reads when it is not, or in the system's own. One with none of those holds what was on disk,
     or what a rule gone since made of it, which no store could turn back.
     Erring toward refusal: a row whose rule changed nothing is refused too (the lane test header's DEFERRED).
       -> null | { ok:false, reason:'uncaptured_check_failed', detail } */
  const ATTRIBUTE_FILES = ':(glob' + (foldCase ? ',icase' : '') + ')**/.gitattributes';
  const CONVERSION_RE = /^(?:text|eol|crlf|ident|filter|working-tree-encoding)(?:=.*)?$/;
  function convertingLine(text) {
    for (const raw of String(text).split('\n')) {
      const words = raw.trim().split(/\s+/);
      if (words[0] && words[0][0] !== '#' && words.slice(1).some(function (w) { return CONVERSION_RE.test(w); })) return raw.trim();
    }
    return '';
  }
  // the attributes file Git reads when core.attributesFile is not set, wherever it can be ($XDG_CONFIG_HOME/git/attributes, or under $HOME)
  function defaultAttributesFiles() {
    const e = (typeof process !== 'undefined' && process.env) || {};
    const homes = [e.HOME, e.HOMEDRIVE && e.HOMEPATH ? e.HOMEDRIVE + e.HOMEPATH : '', e.USERPROFILE].filter(Boolean);
    const dirs = e.XDG_CONFIG_HOME ? [e.XDG_CONFIG_HOME] : homes.map(function (h) { return pathMod.join(h, '.config'); });
    return dirs.map(function (d) { return pathMod.join(d, 'git', 'attributes'); });
  }
  async function storedAsItIsRefusal(gitDir, runIn, workTree, sha, scan) {
    const failed = { ok: false, reason: 'uncaptured_check_failed', detail: 'Git could not read what the restore point says of its bytes, to check it. Nothing was changed' };
    const says = await commitSaysAsItIs(runIn, sha);
    if (says == null) return failed;
    if (says) return null;
    const refused = function (what) {
      return { ok: false, reason: 'uncaptured_check_failed', detail: 'this restore point is older than the checkpoint\'s byte-exact storage, and ' + what + ', so it may hold converted bytes (a Git LFS pointer, other line endings) that a rewind could not turn back into yours. Nothing was changed; restore points taken since go ahead' };
    };
    const cfg = personalConfig.get(gitDir);
    if (!cfg) return failed;
    if (cfg.attributesFile) return refused('your Git config sets core.attributesFile');
    // where Git says its system-wide file is; 129: a Git older than 2.42, which knows no such name and cannot say (the lane test header's DEFERRED)
    const sys = await runIn(['var', 'GIT_ATTR_SYSTEM']);
    if (!sys || (sys.code !== 0 && sys.code !== 129)) return failed;
    for (const file of (sys.code === 0 ? [String(sys.stdout || '').trim()] : []).concat(defaultAttributesFiles())) {
      let text = '';
      try { text = await readText(file); }
      catch (e) { if (!(e && (e.code === 'ENOENT' || e.code === 'ENOTDIR'))) { failNote('checkpoint.attributes', e); return failed; } }
      if (convertingLine(text)) return refused('your Git reads an attributes file of its own that asks it to convert files');
    }
    const listed = await runIn(['diff-tree', '-r', '-z', '--no-renames', '--name-only', emptyTreeLike(sha), sha, '--', ATTRIBUTE_FILES]);
    if (!listed || listed.code !== 0 || listed.truncated) return failed;
    const held = await ignoreFiles(runIn, sha, nulNames(listed));
    if (held === false) return failed;
    if (held) for (const [p, text] of held) if (convertingLine(text)) return refused('its "' + p + '" asks Git to convert files');
    for (const p of scan.attributeFiles()) {
      let text;
      try { text = await readText(pathMod.join(workTree, p)); }
      catch (e) { failNote('checkpoint.attributes', e); return failed; }
      if (convertingLine(text)) return refused('"' + p + '" in your folder asks Git to convert files');
    }
    return null;
  }
  return {
    replacedFolders: replacedFolders, repoOnPath: repoOnPath, repoRefusal: repoRefusal,
    gitlinkOverFiles: gitlinkOverFiles, gitlinkRefusal: gitlinkRefusal,
    gitlinkOverFile: gitlinkOverFile, gitlinkFileRefusal: gitlinkFileRefusal,
    targetKinds: targetKinds, entryKinds: entryKinds, recordsGitlinkUnder: recordsGitlinkUnder,
    linkRecords: linkRecords, symlinkRefusal: symlinkRefusal, namesReadApart: namesReadApart,
    twinsRefusal: twinsRefusal, foldedTwoRefusal: foldedTwoRefusal, storedAsItIsRefusal: storedAsItIsRefusal
  };
}

module.exports = { createRestoreGuards: createRestoreGuards };
