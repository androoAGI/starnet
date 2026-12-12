/* sidecar/checkpoint/tree-scan.js — bounded no-follow work-tree walk, link/mount classification, and .gitignore plain-rule pruning.
   Extracted from sidecar/checkpoint-store.js (Wave 2J). Pure ambient-DI: fs/path/clock/limits are injected by makeCheckpointStore. */
'use strict';

const SCAN_CONCURRENCY = 8;                         // folders listed at once
// a .gitignore line the walk may prune by: one plain name, optionally `/`-anchored or `**/`-prefixed, optionally `/`-ended
// (a folder only)
const PLAIN_IGNORE_RE = /^(\*\*\/)?(\/)?([A-Za-z0-9._-]+)(\/)?$/;

function createTreeScanner(ctx) {
  const { fs, fsp, pathMod, failNote, listDir, lstatAsync, statAsync, readText, scanLimits, scanClock,
    winPaths, foldCase, foldName, foldPath, byText, ancestorsOf, atOrBelow, atOrBelowAny, gitFold,
    holdsNonAscii, readsAsAscii, SHORT_NAME_RE } = ctx;
  // libuv's UV_FS_O_EXLOCK, which Node does not name (Windows): an open that shares nothing, refused while another program has that file or
  // folder open, a file held without delete sharing, a working folder or a watched one among them (scanTree's heldBelow)
  const EXLOCK = 0x10000000;
  const openClosed = async (abs, flags) => {
    if (fsp) { const h = await fsp.open(abs, flags); await h.close(); } else fs.closeSync(fs.openSync(abs, flags));
  };
  // whether Git for Windows could not delete this file, or remove this folder once emptied: open elsewhere, or a read-only folder (its rmdir
  // never clears that attribute); one gone since its listing is not in use. A FILE a running program maps as its own image (an .exe, a .dll it
  // loaded) has no handle an open sees, and Git cannot delete it either: an open for writing that shares nothing is refused (undo review 12).
  // A read-only file is not asked so (Git clears that attribute itself, and the open would be refused for it), so one that is a program image
  // (it starts "MZ", as every image does) counts as in use, erring toward refusal
  async function inUse(abs, dir) {
    try { await openClosed(abs, EXLOCK); }
    catch (e) { return !(e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')); }
    let mode;
    try { mode = (await lstatAsync(abs)).mode; }
    catch (e) { return !(e && e.code === 'ENOENT'); }
    if (dir) return (mode & 0o200) === 0;
    if ((mode & 0o200) === 0) {
      try {
        const head = Buffer.alloc(2);
        const h = fsp ? await fsp.open(abs, 'r') : null, fd = h ? null : fs.openSync(abs, 'r');
        try { if (h) await h.read(head, 0, 2, 0); else fs.readSync(fd, head, 0, 2, 0); }
        finally { if (h) await h.close(); else fs.closeSync(fd); }
        return head[0] === 0x4d && head[1] === 0x5a;
      } catch (e) { return !(e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')); }
    }
    try { await openClosed(abs, ((fs.constants && fs.constants.O_RDWR) || 2) | EXLOCK); }
    catch (e) { return !(e && (e.code === 'ENOENT' || e.code === 'ENOTDIR')); }
    return false;
  }
  /* classifyEntry — what one listed entry is, decided from the LISTING, never by following it. On Windows a listing marks
     EVERY reparse point as a link (libuv's scandir reads FILE_ATTRIBUTE_REPARSE_POINT): that is the check that sees a
     volume mount point, which lstat (and so Node 22's isSymbolicLink() on a stat) reads as a plain folder. lstat then
     names it: a link (junction, directory or file symlink), a folder (a mount point, or another folder reparse point:
     left out too), nothing (a dangling mount point: a link, 'unreadable', never 'gone'; one deleted since the listing
     reads the same, erring toward refusal), or a plain FILE (a cloud placeholder or a deduplicated file: virtualized content with no other path
     behind it, read like any file, as Git reads it). POSIX: a symlink is a link; a folder on another device than the root's
     own folder is a mount (a bind mount of the SAME file system keeps its device and is not told apart: documented, not
     detected). A `.git` entry is never content; one that is itself a link (or, POSIX, a mount point) is marked so: Git
     never reads it, but `reset --hard` deletes through it when it empties the folder holding it (gitLinks, linksBelow).
     A `.git` that is a real folder is marked too (gitFolder): reset empties it with its folder, through any link in it. */
  async function classifyEntry(absDir, ent, rootDev) {
    const name = String(ent.name);
    if (name === '.git' || (winPaths && name.toLowerCase() === '.git')) {   // Git never reads it as content
      if (ent.isSymbolicLink()) return { kind: 'git', linkKind: 'git-link' };
      if (rootDev != null && ent.isDirectory()) {
        let st;
        try { st = await lstatAsync(pathMod.join(absDir, name)); }
        catch (e) { return e && e.code === 'ENOENT' ? { kind: 'gone' } : { kind: 'git', linkKind: 'git-link' }; }
        if (st.dev !== rootDev) return { kind: 'git', linkKind: 'git-link' };
      }
      return { kind: 'git', linkKind: '', gitFolder: !!ent.isDirectory() };
    }
    if (ent.isSymbolicLink()) {
      if (!winPaths) return { kind: 'link', linkKind: 'symlink' };
      let st;
      try { st = await lstatAsync(pathMod.join(absDir, name)); }
      // ENOENT too: libuv's lstat follows a reparse point it cannot read as a link (a mount point named by volume GUID),
      // so a dangling one reads as gone. A link, unreadable: left out, recorded, and refused on a rewind's path
      catch (_) { return { kind: 'link', linkKind: 'unreadable' }; }
      if (st.isSymbolicLink()) return { kind: 'link', linkKind: 'junction-or-symlink' };
      if (st.isDirectory()) return { kind: 'link', linkKind: 'mount-point' };
      return { kind: 'file' };
    }
    if (ent.isDirectory()) {
      if (rootDev == null) return { kind: 'dir' };
      let st;
      try { st = await lstatAsync(pathMod.join(absDir, name)); }
      catch (e) { return e && e.code === 'ENOENT' ? { kind: 'gone' } : { kind: 'link', linkKind: 'unreadable' }; }
      return st.dev !== rootDev ? { kind: 'link', linkKind: 'mount-point' } : { kind: 'dir' };
    }
    return { kind: 'file' };
  }
  /* parsePlainIgnores — the .gitignore lines the walk may PRUNE by: one plain name ([A-Za-z0-9._-]), bare, `/`-anchored or
     led by a double-star folder wildcard, with or without a trailing `/` (Git strips a trailing CR and unescaped
     trailing spaces the same way). Anything else (globs, paths, escapes) is simply not used, so the walk enters more
     than Git does, never less. Where the file system folds case a name matches in any case, as Git's core.ignorecase
     matches it there, and a folder only another case names is kept out as a target's rule keeps one (scanTree's
     pruneBy, keptOut).
     NEGATIONS: a `!` line can re-include a folder an ignore rule excluded, so every one is kept (negationMatcher) and a
     folder any of them could match is never pruned. Only the folder itself counts: Git cannot re-include a path below
     an excluded folder, so `!.vscode/settings.json` never stops `node_modules` from being pruned. The walk's reading
     of a rule is never the last word on a folder it prunes: Git is asked (scanTree's opts.ignored), and a folder Git
     reads is entered. dirOnly: a rule ending in `/` names folders only (a file it never names: keptFile).
     Pruning decides more than time. A path the shadow index tracks below a pruned folder is still checked link by link
     (prepareCapture, restoreLinkConflicts), but what a rewind's capture takes is decided by it: a folder (or a file) a
     rule of the target only names is kept out of that capture (keptOut), so its untracked files stay where they are,
     and one the walk enters is captured by what Git ignores now. A rewind that changes a rule the walk cannot read
     (a glob, a path), or changes any rule beside a negation, is refused (restore's THE RULES A REWIND CHANGES): its
     undo, under the other side's rules, could not keep in place what that rule ignores. */
  function parsePlainIgnores(text, base) {
    const list = [], negs = [];
    const src = String(text), body = src.charCodeAt(0) === 0xFEFF ? src.slice(1) : src;   // Git skips a UTF-8 BOM too
    for (const line of ruleLines(body)) {
      if (line[0] === '!') { negs.push(negationMatcher(line.slice(1), base)); continue; }
      const m = plainRule(line);
      if (m) list.push({ base: base, name: m[3], anchored: !!m[2], dirOnly: !!m[4] });
    }
    return { list: list, negs: negs, nul: body.indexOf('\0') >= 0 };
  }
  // a .gitignore's rules as Git reads them: one per line, a trailing CR and unescaped trailing spaces dropped, blank and
  // `#` lines skipped (text: a BOM already dropped)
  function ruleLines(text) {
    const out = [];
    for (const raw of String(text).split('\n')) {
      const line = raw.replace(/\r$/, '').replace(/(^|[^\\]) +$/, '$1');
      if (line && line[0] !== '#') out.push(line);
    }
    return out;
  }
  // one plain name (PLAIN_IGNORE_RE: m[2] anchored, m[3] the name, m[4] a folder only) | null
  function plainRule(line) {
    const m = PLAIN_IGNORE_RE.exec(String(line));
    return !m || (m[1] && m[2]) || m[3] === '.' || m[3] === '..' ? null : m;
  }
  /* pruneBy — would the walk prune the folder `name` (childRel) in dirRel by these rules ({ list, kept, negs }: rulesIn)?
     'own': a rule of the work tree names it as spelled, so Git ignores it; 'kept': only the target's rules name it, or a
     rule names it only in another case where the file system folds case, so Git is told to leave it out (keptOut); '':
     no rule names it, or a negation could re-include it. */
  function pruneBy(rules, dirRel, childRel, name) {
    const lower = String(name).toLowerCase();
    const at = function (r) { return !r.anchored || r.base === dirRel; };
    const exact = function (r) { return r.name === name && at(r); };
    const folded = function (r) { return (r.name === name || (foldCase && r.name.toLowerCase() === lower)) && at(r); };
    const by = rules.list.some(exact) ? 'own' : rules.kept.some(folded) || (foldCase && rules.list.some(folded)) ? 'kept' : '';
    return by && !rules.negs.some(function (n) { return n(childRel, name); }) ? by : '';
  }
  /* keptFile — is the FILE `name` (childRel) in dirRel one only the target's rules name (a rule for files and folders
     alike, `name` or `/name`, never `name/`), in any case where the file system folds case, that no negation could
     re-include? A rewind keeps it out of its capture as it keeps such a folder out (scanTree's keptOut), so it stays
     where it is, out of the undo row, as an ignored file does: its undo, under the target's rules, then leaves it too. */
  function keptFile(rules, dirRel, childRel, name) {
    if (!rules.kept.length) return false;
    const lower = String(name).toLowerCase();
    const named = rules.kept.some(function (r) {
      return !r.dirOnly && (r.name === name || (foldCase && r.name.toLowerCase() === lower)) && (!r.anchored || r.base === dirRel);
    });
    return named && !rules.negs.some(function (n) { return n(childRel, name); });
  }
  /* negationMatcher — could this negation match the FOLDER (rel: its path from the work-tree root; name: its own name)?
     Over-answers yes, never no: a single star and `?` match within one path segment, a bracket expression one character
     of it, an escaped character itself, and a double star anything, slashes and nothing included (Git's own leading,
     middle and trailing double-star forms match less), all case-insensitively (Git's core.ignorecase can make `!Build`
     re-include `build`). A bracket expression Git could read otherwise (a `[:class:]` inside, no closing `]`), an
     escaped `/`, a lone trailing `\` or a control character (Git reads a line up to a NUL) matches everything. A
     pattern with a `/` (or a leading `/`) is matched against the folder's path from the .gitignore's own folder; one
     without, against its name, at any depth. Before undo review 1 a bracket, an escape or a double star anywhere
     matched every folder, so github/gitignore's VisualStudio.gitignore (its double-star negation of a Packages build
     folder beside `node_modules/`) pruned nothing below it. Since undo review 2 a rewind that changes a rule beside any
     negation is refused, and Git itself has the last word on every folder the walk prunes (scanTree's opts.ignored). */
  function negationMatcher(pattern, base) {
    const always = function () { return true; };
    let p = String(pattern);
    const anchored = p[0] === '/';
    if (anchored) p = p.slice(1);
    p = p.replace(/\/+$/, '');
    // a NUL or another control character: Git reads a line as a C string (`!node_modules<NUL> x` is `!node_modules`),
    // so such a negation matches everything here (undo review 2)
    if (!p || /\\\//.test(p) || /[\x00-\x1f\x7f]/.test(p)) return always;
    let src = '';
    for (let i = 0; i < p.length;) {
      const ch = p[i];
      if (ch === '\\') {                                // an escaped character is itself
        if (i + 1 >= p.length) return always;
        src += p[i + 1].replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');
        i += 2;
      } else if (ch === '*') {
        let j = i;
        while (p[j] === '*') j++;
        if (j - i < 2) src += '[^/]*';
        else if (p[j] === '/') { src += '(?:.*/)?'; j++; }   // `**/`: any folders, none too
        else src += '.*';
        i = j;
      } else if (ch === '?') { src += '[^/]'; i++; }
      else if (ch === '[') {                            // one character, never `/`, as wildmatch finds the end
        let j = i + 1;
        if (p[j] === '!' || p[j] === '^') j++;
        if (p[j] === ']') j++;
        while (j < p.length && p[j] !== ']') {
          if (p[j] === '[' && p[j + 1] === ':') return always;
          j += p[j] === '\\' ? 2 : 1;
        }
        if (j >= p.length) return always;
        src += '[^/]';
        i = j + 1;
      } else { src += ch.replace(/[.+^${}()|\]/]/g, '\\$&'); i++; }
    }
    const re = new RegExp('^' + src + '$', 'i');
    const pathy = anchored || p.indexOf('/') >= 0;
    return function (rel, name) {
      if (!pathy) return re.test(name);
      if (!base) return re.test(rel);
      return rel.indexOf(base + '/') === 0 ? re.test(rel.slice(base.length + 1)) : true;
    };
  }
  /* scanTree — the bounded walk of one work tree that NEVER follows a link: breadth-first, SCAN_CONCURRENCY folders listed
     at once, each entry classified by classifyEntry. It skips `.git`, the folders a plain .gitignore name excludes, and the
     EMBEDDED REPOSITORIES opts.nested(rels) names among the folders that hold a `.git` (nestedRepos: Git records one as a
     gitlink and never reads inside it; a folder it cannot answer for refuses the walk), and refuses (the capture is
     skipped, health says why) past scanLimits: entry count, folder depth, wall time. Its lists come back sorted, so an
     unchanged tree records the same links every time.
       -> { ok:true, links:[{ path, kind }], gitLinks:[rel], gitFolders:[rel], gitFiles:[rel], prunedDirs:[rel], keptOut:[rel], nestedDirs:[rel],
            walkPath(p), linkOnPath(p), entryAt(p), gitHolders(p), contents(rel), linksBelow(rel), spelledApart(p), aliasOn(p), prunedOnChain(p), afterReset(...),
            ignoreNotes(), foldedTwo(), attributeFiles(), count(), refusal() } | { ok:false, reason }
     count() is how many entries of the person's own files and folders it has listed so far, the walk's and on demand.
     GIT'S OWN ANSWER (opts.ignored, undo review 2): every folder a plain rule of the work tree prunes is asked of Git in
     one go once the walk is done (check-ignore, scanFor), and one Git does not ignore is entered after all: a negation
     in a `.GITIGNORE` (Git opens .gitignore where the file system folds case, and the walk reads every spelling now
     too), or one holding a NUL (Git's line ends there), re-included a node_modules the walk had pruned, so a junction in
     it was never left out of Git's view; the capture read through it and the reset deleted the files behind it, ok:true.
     ignoreNotes(): the .gitignore files the walk read that hold a negation or a NUL byte (restore's THE RULES A REWIND
     CHANGES).
     gitLinks: the `.git` entries in the folders it listed (not inside an embedded repository) that are links themselves;
     gitFolders: the same for a `.git` that is a real folder, below the root (never listed by the walk: linksBelow; off
     Windows a `.GIT` in another case is listed by the walk as content, and counted here, a folder, or in gitFiles, a
     file: listOne);
     gitFiles: the same for a `.git` that is a plain file in a folder the walk entered (one looksLikeRepo does not take
     for a repository: a worktree's gitfile, one Git does not read as a gitfile, or one naming no repository).
     entryAt(p) is what stands at p, through the same listings: { kind, rel } ('file', 'dir', 'link' or 'git'; rel the
     on-disk spelling, case-folded where the file system folds case), or null when nothing does or a folder above it is
     not a plain folder. gitHolders(p) is the folders on p's chain (below the root, p itself when it is a folder) whose
     listing holds a `.git` of any kind, through the same listings, up to the first folder of p that is not there.
     contents(rel) is what the folder rel holds, through the same listings: { count } (null when it is not there).
     walkPath(p) walks one '/'-path's folder chain through the listings (listing a folder the walk did not enter on
     demand, never through a link) and returns { link, spelled } for the first component that is a link (on-disk name / as
     `p` spelled it), or { dir } when every component is a plain folder (on-disk names), else null. A component that does
     not exist, or is a file, ends the chain: nothing there for Git to be led through. linkOnPath(p) is its link answer
     alone. linksBelow(rel) lists every folder at or below rel on demand, pruned or embedded alike, the inside of a
     real `.git` folder too (entry.c remove_subtree has no case for `.git`: it empties one through a junction such as a
     linked .git/hooks or a relocated .git/lfs), and returns the links in it, a `.git` that is itself a link included
     (null past the budget). What it lists inside a `.git` folder has an entry count of its own (the same maximum), so
     Git's own data never uses up the count of the person's files, and a refusal over it names that `.git` (r5). A link
     listed inside an embedded repository or inside a `.git` folder is never added to `links`: Git does not read there,
     so there is nothing to leave out of its view.
     opts.targetRules (a rewind's walk: targetIgnoreRules) maps a folder (folded) to the text of the TARGET's own .gitignore
     there, where it differs from the work tree's: its plain names prune too (final review 2). A folder only they prune
     is pruned and listed in keptOut, whatever the target holds in it (undo closure: walked where the target held a
     path there, the rewind never listed it whole as its undo, pruning it by the rewound .gitignore, then had to, and
     its undo took the untracked files a rule had kept out of the first capture and deleted them), and so is one a rule
     names only in another case where the file system folds case (undo review 1: `Node_modules` against node_modules,
     ignored by Git's core.ignorecase, was walked, and the undo took and deleted it). Git does not ignore a keptOut
     folder by the work tree's own rules, so the capture leaves it out by an info/exclude line (prepareCapture), a
     rewind's checks ask Git with that line written, and a file there the rewind writes over or deletes is taken by name
     (restore's forced capture, restoreUncapturedConflicts). Negations of both count, so a folder either could re-include
     is walked. A FILE only the target's rules name (a rule for files and folders alike) is kept out the same way
     (keptFile, listed in keptOut: undo review 2, the person's ignored .env that its undo took and deleted).
     prunedOnChain(p): p is a path the reset will write; the outermost folder on its chain that is not there now (the
     reset makes it) and that the walk would prune if it stood there (pruneBy, by the rules of the deepest folder it
     entered on the chain and the target's .gitignore texts in the folders made below it), or ''. An undo prunes such a
     folder (it stands there by then) and lists what the target and its row hold below it, as restore lists the walk's
     own pruned folders before its commit.
     afterReset(writes, removes, made, prunedMade, undoPaths): how many files and folders the undo of this rewind will
     list, its walk and its checks, on the tree the reset leaves: every entry of each folder its walk lists (each folder
     this walk listed that is still there, each folder the reset makes inside one it enters that no rule prunes), and of
     each folder its checks list on demand on the way to a path the target or the undo row holds below a folder it does
     not enter (undoPaths: restore's listUnder of those folders with the undo row staged). writes: the paths the reset
     writes, removes: the paths it deletes, made: the folders it makes, prunedMade: those a rule prunes. A folder the
     reset empties is gone (Git removes a folder once it has deleted all it held), and a folder no listing holds is
     listed now, on demand, so the count is exact as Git's reset goes: the undo's own count of the tree its reset leaves
     is the count its rewind took, never past the budget (undo review 2: a count that kept every folder the reset
     empties refused the undo of a completed rewind). It counts the folders this walk skipped as repositories as the
     undo's walk skips them: the undo's nestedRepos asks the target's index, and where that answers otherwise than this
     walk's index (a gitlink the reset adds or drops at a folder of files, a write or a deletion below a repository) the
     rewind is refused (gitlinkOverFiles, repoOnPath; undo review 3: a linked worktree the reset dropped the gitlink of
     was walked whole by the undo, and nestedRepos answered "none" from a listing cut off under the target's index).
     -> number | null (a folder could not be listed: refusal())
     spelledApart(p): the first entry on p's chain that foldName reads as one with p's component and Git's own fold does not,
     { have: on disk, want: as p spells it }, or a component outside ASCII no listing shows in either fold that the file system answers for all the same
     (macOS's normalization, say), { have: '', want } | null (namesReadApart: undo reviews 7, 8). foldedTwo(): the first two entries of one folder, of all it has
     listed so far, that foldName reads as one and Git's fold as two, or the first that reads as all ASCII { first, second: '' } | null (foldedTwoRefusal);
     caseTwins(): two entries of one folder that Git's own fold reads as one too (A-Z alone), which only a folder that reads case apart holds, the
     first two of the folder first in byte order of all the walk and the checks listed, outside an embedded repository and a `.git` folder: a capture
     of its own walk is skipped, a rewind refused (undo review 9) | null. One pair is kept for every folder listed, with no list to fill (undo review
     10: eight pairs at the top of a clone, listed before nestedRepos named it, filled a list of eight, and the person's pair past them was never seen).
     CASE APART (opts.probeCase, a rewind's walk: undo review 9). Every folder it lists, on demand too, is asked whether it reads case apart, as a folder
     WSL makes does (Windows' per-folder case sensitivity; fsutil marks one without administrator rights; a case-sensitive volume): one of its names
     with a letter A-Z, that letter in the other case, is not there. A folder that holds nothing, or only names with no letter A-Z, is not asked: no
     name there can ask it. Git (core.ignorecase) reads two such names as one and opens `.gitignore` by its exact name, so its reading of such a folder
     is not the walk's. caseRefusal(writes, removes, { rewrites, gitlinkUnder, gitlinkBack }) (writes: the paths the reset writes that the index lacks, removes:
     those it deletes, rewrites: those it writes over, each as the tree spells it; gitlinkUnder(rel), gitlinkBack(rel): whether the target, and the tree the
     capture staged, record a gitlink at or below rel, '' the whole tree) -> the first of these, of the folders outside an embedded repository and a `.git`
     folder, or null. A folder's entries CHANGE where the reset adds one, deletes one or turns one from a file into a folder or back: a file, a folder it makes
     or empties (Git removes a folder once it has deleted all it held), the empty folder of a gitlink it records or drops (Git makes one and removes it: undo
     review 10), a gitlink or a FILE written where a folder stands. A folder MUST GO where the reset empties it, or writes a FILE at it or above it, and the
     root where it leaves that holding nothing (undo review 11: Git can leave any of them, WHAT GIT LEAVES at foldedTwoRefusal). U is the folders that hold
     nothing which the reset writes into, those that hold no file where it writes, with each folder that holds only such: its undo empties or deletes every one, and no capture makes one again;
       { dir, why: 'letters' }: a folder whose entries change that holds something before the reset and after it, a name with a letter A-Z on one side
         only (its undo would ask it on the other side);
       { dir, why: 'partial', name, undo }: a folder that must go holding a name with no letter A-Z, unless that name is all it holds and is a file or a
         folder that goes too (Git leaving some of what it holds, its undo could not ask it); undo: such a folder its undo would have to remove, one the
         reset makes or fills from nothing;
       { dir, why: 'unasked' }: one whose entries change that holds something now and was not asked, unless the reset empties it (each name there holds no
         letter A-Z, so Git reaches it by its one spelling whatever the folder reads, and removes the folder) (undo review 10: CSD5, a FILE there the reset
         made a folder of, which took the folder's case, so the undo, writing that FILE back, could not empty it);
       { dir, why: 'empty', detail, at, whole }: one that holds nothing now, which the reset writes into, or one that holds no file, where it writes a FILE or a gitlink (at), unless
         the folder above the top of its chain in U holds besides them a name with a letter A-Z ('parent') and the target records no gitlink there ('gitlink';
         where a chain reaches the root, whole: anywhere in the target; 'unlisted': Git could not say). Its undo then empties the folder as it was written,
         whatever it reads, and the folder above it is one the undo asks on both sides (undo review 10: CSGE, a gitlink's empty folder in it, and EP, the
         folder above it holding only names with no letter A-Z besides it, each stranded the undo; undo review 11: another folder that holds nothing, which
         its undo empties too, counted as that name);
       { dir, why: 'made', detail }: a folder the reset makes, or fills from nothing, where the target records a gitlink ('gitlink'; 'unlisted': Git could
         not say): its undo would have to remove it, which 'standing' refuses;
       { dir: '', why: 'rootEmpty', name }: the reset leaves the root holding nothing and drops a gitlink, which its undo would write into a folder
         that holds nothing;
       { dir, why: 'apart', name, flipped }: a folder that reads case apart, unless the reset deletes every entry it holds, each spelled as it stands
         at every component of its path, and writes nothing at or below it, so Git removes it (an empty folder the rewind wrote into is one its undo
         empties so; undo review 10, NEST1: a folder respelled in another case since the last capture, deleted under the tree's spelling, was not
         there for Git to delete, and the rewind answered ok with it standing);
       { dir, why: 'spelled', want, back }: a path the reset deletes, writes or writes over that a tree spells otherwise than the disk at a component that
         stands (dir: as the disk spells it; want: as the tree does; back: the tree its capture staged), but a file it deletes first and a folder of files where
         it writes a FILE, which go whatever their spelling. The steering of undo review 10: no rewind goes by a spelling that is not the disk's;
       { dir, why: 'standing', detail }: a folder that must go where the tree its capture staged records a gitlink, or where the reset leaves the root holding
         nothing, anywhere in that tree ('gitlink'; 'unlisted': Git could not say): were it left standing, its undo would write that gitlink into a folder that holds nothing;
       { dir: '', why: 'twins', name, other }: two of the paths the reset writes spelling one name two ways Git reads as one;
       { dir, why: 'held', name }: a folder that reads case apart which the exception of 'apart' lets through, where a file or folder below it is in use;
       { dir, why: 'stops', name }: a folder where the reset writes a FILE, or a FILE it makes a folder of, where that, or a file
         or folder below it, is in use (Git stops there, the rest of the rewind not done);
       { dir, why: 'inuse', name, over }: a file the reset deletes, or writes over (over), that is in use (Git leaves the one, the rewind not complete, and
         stops at the other, its index unwritten: undo review 12).
     heldBelow(rel, own): the first file or folder at or below the folder rel (rel itself only with own) that another program has open or runs as its own
     image, or that is a read-only folder (inUse), asked of the file system (Windows' alone: POSIX deletes what is open, and no row has run on macOS) | ''. Each
     is asked as late as the checks go, so what another program opens after is not seen.
     attributeFiles(): the .gitattributes files of those folders (storedAsItIsRefusal). aliasOn(p): the first component of p of a
     Windows short name's shape that no listing shows and the file system answers for, its path as p spells it | ''. */
  async function scanTree(workTree, opts) {
    const nestedOf = opts && typeof opts.nested === 'function' ? opts.nested : null;
    const ignoredOf = opts && typeof opts.ignored === 'function' ? opts.ignored : null;
    const targetRules = opts && opts.targetRules instanceof Map ? opts.targetRules : null;
    const started = scanClock.now();
    const listings = new Map();                         // folder rel ('' = the root) -> { byName, byFold, hasGit, count }
    const rulesOf = new Map();                          // a folder the walk entered (folded) -> the rules its children are pruned by
    const walkListed = new Set();                       // the folders (folded) whose entries the walk itself counted
    const ignoreNotes = [];                             // the .gitignore files it read that hold a negation or a NUL byte
    const links = [], linkSeen = new Set(), prunedDirs = [], keptOut = [], nestedDirs = [], nestedSet = new Set();
    const gitLinks = [], gitLinkSeen = new Set();       // `.git` entries that are links: never content, never left out
    const gitFolders = [], gitFolderSeen = new Set();   // `.git` entries that are real folders, below the root
    const gitFiles = [], gitFileSeen = new Set();       // `.git` entries that are plain files, below the root
    let entries = 0, gitEntries = 0, refusal = '';      // gitEntries: listed inside a `.git` folder (linksBelow only)
    let foldedTwo = null;                               // the first two entries of one folder foldName reads as one and Git's fold as two, or one that reads as all ASCII
    const twins = new Map();                            // folder rel -> its first two entries Git's own fold reads as one (A-Z alone), { rel, first, second }
    const apart = [];                                   // a rewind's walk (opts.probeCase): the folders that read case apart, { rel, name, flipped }
    const askedDirs = new Set();                        // a rewind's walk: the folders (folded) whose case one of their names asked
    const probeCase = !!(opts && opts.probeCase) && foldCase;
    const attributeFiles = [];                          // the entries named .gitattributes it listed
    const refuse = function (why) { if (!refusal) refusal = why; };
    const overTime = function () {
      if (!refusal && scanClock.now() - started > scanLimits.deadlineMs) refuse('checking it took longer than ' + Math.round(scanLimits.deadlineMs / 1000) + ' s');
      return !!refusal;
    };
    const absOf = function (rel) { return rel ? pathMod.join(workTree, rel) : workTree; };
    const inNested = function (rel) {
      if (!nestedSet.size) return false;
      const f = foldPath(rel);
      for (let i = f.indexOf('/'); i >= 0; i = f.indexOf('/', i + 1)) if (nestedSet.has(f.slice(0, i))) return true;
      return nestedSet.has(f);
    };
    const gitFolderOf = function (rel) {                // the `.git` folder rel is at or below, else '' (only linksBelow lists one)
      const parts = String(rel).split('/');
      const at = parts.findIndex(function (c) { return c === '.git' || (winPaths && c.toLowerCase() === '.git'); });
      return at < 0 ? '' : parts.slice(0, at + 1).join('/');
    };
    const inGitFolder = function (rel) { return !!gitFolderOf(rel); };
    let rootDev = null;
    if (!winPaths) {
      // stat, not lstat: Git reads a root that is itself a link (a workspace moved to a bigger disk and linked back)
      // through it, so the folder it names sets the device the children are compared with, not the link's file system
      try { rootDev = (await statAsync(workTree)).dev; }
      catch (e) { if (!(e && e.code === 'ENOENT')) return { ok: false, reason: 'the folder could not be read (' + String((e && e.code) || 'error').slice(0, 24) + ')' }; }
    }
    function record(rel, listing) {                     // the links one listed folder holds, each added to `links` once
      for (const v of listing.byName.values()) {
        const p = rel ? rel + '/' + v.name : v.name;
        if (v.kind === 'git' && v.linkKind && !gitLinkSeen.has(p)) { gitLinkSeen.add(p); gitLinks.push(p); }
        if (v.kind === 'git' && v.gitFolder && rel && !gitFolderSeen.has(p)) { gitFolderSeen.add(p); gitFolders.push(p); }
        if (v.kind === 'git' && !v.linkKind && !v.gitFolder && rel && !gitFileSeen.has(p)) { gitFileSeen.add(p); gitFiles.push(p); }
        if (v.gitNamed && rel && v.kind === 'dir' && !gitFolderSeen.has(p)) { gitFolderSeen.add(p); gitFolders.push(p); }   // a `.GIT`, off Windows
        if (v.gitNamed && rel && v.kind === 'file' && !gitFileSeen.has(p)) { gitFileSeen.add(p); gitFiles.push(p); }
        if (v.kind !== 'link') continue;
        if (!linkSeen.has(p)) { linkSeen.add(p); links.push({ path: p, kind: v.linkKind }); }
      }
    }
    // list one folder; its links are recorded at once (on demand), or by the walk once it knows the folder is not an
    // embedded repository (deferred)
    async function listOne(rel, deferred) {
      if (refusal) return null;
      let ents;
      try { ents = await listDir(absOf(rel)); }
      catch (e) {
        const code = e && e.code;
        if (code === 'ENOENT' || code === 'ENOTDIR') return null;   // gone since its parent was listed: nothing to follow
        if (code === 'EACCES' || code === 'EPERM') { failNote('checkpoint.links.unreadable', e); return null; }   // Git cannot enter it either
        refuse('a folder in it could not be listed (' + String(code || 'error').slice(0, 24) + ')');
        return null;
      }
      const gitFolder = gitFolderOf(rel);
      if (gitFolder) {                                  // Git's own data: counted apart from the person's files, and named
        gitEntries += ents.length;
        if (gitEntries > scanLimits.maxEntries) { refuse('the Git folders (.git) the rewind would delete hold more than ' + scanLimits.maxEntries + ' files and folders (counted up to "' + gitFolder + '")'); return null; }
      } else {
        entries += ents.length;
        if (entries > scanLimits.maxEntries) { refuse('it holds more than ' + scanLimits.maxEntries + ' files and folders'); return null; }
      }
      const dirAbs = absOf(rel);
      const kinds = await Promise.all(ents.map(function (ent) { return classifyEntry(dirAbs, ent, rootDev); }));
      const byName = new Map(), byFold = new Map();
      let hasGit = false;
      for (let i = 0; i < ents.length; i++) {
        if (kinds[i].kind === 'gone') continue;
        const name = String(ents[i].name);
        // wherever the file system folds case (macOS, a Linux work tree on a case-insensitive mount: WSL's /mnt/c, ext4
        // casefold, vfat/exFAT), Git skips a `.GIT` (core.ignorecase) and reads x/.git through it as the mark of an
        // embedded repository, whatever core.ignorecase says. classifyEntry folds that name on Windows only, so the walk
        // still enters it, but it counts as Git's here on every platform: the folder holds a `.git`. On a case-sensitive
        // volume Git refuses to add any `.GIT` path (verify_dotfile: add exits 128), so this only adds refusals there
        const gitNamed = kinds[i].kind !== 'git' && name.toLowerCase() === '.git';
        if (kinds[i].kind === 'git' || gitNamed) hasGit = true;
        const v = { name: name, kind: kinds[i].kind, linkKind: kinds[i].linkKind || '', gitFolder: !!kinds[i].gitFolder, gitNamed: gitNamed };
        byName.set(v.name, v);
        const fold = foldName(v.name), prev = byFold.get(fold), at = rel ? rel + '/' : '';
        if (!foldedTwo && readsAsAscii(v.name)) foldedTwo = { first: at + v.name, second: '' };
        if (!foldedTwo && prev && gitFold(prev.name) !== gitFold(v.name)) foldedTwo = { first: at + prev.name, second: at + v.name };
        // two names in A-Z case apart side by side, which only a folder that reads case apart holds and Git's own fold reads as one (undo review 9),
        // the first pair of every folder listed, inside an embedded repository too until the walk knows it is one (caseTwins)
        if (foldCase && prev && gitFold(prev.name) === gitFold(v.name) && !twins.has(rel)) twins.set(rel, { rel: rel, first: at + prev.name, second: at + v.name });
        if (!prev || v.kind === 'link') byFold.set(fold, v);
        if (fold === '.gitattributes' && v.kind === 'file') attributeFiles.push(at + v.name);
      }
      // CASE APART (undo review 9): one of its names with a letter A-Z, that letter in the other case, is not there, so this folder reads
      // case apart (Windows' per-folder case sensitivity, on every folder WSL makes and any fsutil marks; a case-sensitive volume)
      if (probeCase && !gitFolder) {
        for (const v of byName.values()) {
          if (!/[A-Za-z]/.test(v.name)) continue;
          const flipped = v.name.replace(/[A-Za-z]/, function (c) { return c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase(); });
          if (byName.has(flipped)) continue;            // its twin, side by side (caseTwins): another name asks
          const there = await lstatAsync(pathMod.join(dirAbs, flipped)).then(function () { return true; }, function () { return false; });
          askedDirs.add(foldPath(rel));
          if (!there) apart.push({ rel: rel, name: (rel ? rel + '/' : '') + v.name, flipped: (rel ? rel + '/' : '') + flipped });
          break;
        }
      }
      const listing = { byName: byName, byFold: byFold, hasGit: hasGit, count: ents.length };
      listings.set(rel, listing);
      if (!deferred && !inNested(rel) && !inGitFolder(rel)) record(rel, listing);
      return listing;
    }
    // the rules a folder's children are pruned by: list (the work tree's own plain names), kept (the target's, a rewind's
    // walk only), negs (both). Every entry named .gitignore is read, in any case where the file system folds case: Git
    // opens `.gitignore` and gets the `.GITIGNORE` there (undo review 2: its negation re-included a folder the walk pruned
    // by the root's rule, and Git read through a junction in it). In a folder that reads case apart Git does not, so its
    // rules are not this walk's there, and a rewind whose checks list such a folder is refused unless its reset empties it,
    // each entry as it is spelled (CASE APART: caseRefusal, undo reviews 9 and 10). One that holds a negation or a NUL byte is noted (ignoreNotes: a rewind that
    // changes any .gitignore is refused beside one)
    async function rulesIn(dir, listing) {
      let rules = dir.rules;
      for (const gi of listing.byName.values()) {
        if (gi.name !== '.gitignore' && !(foldCase && gi.name.toLowerCase() === '.gitignore')) continue;
        if (gi.kind !== 'file') continue;               // a .gitignore that is a link: Git skips it too
        let text;
        try { text = await readText(pathMod.join(absOf(dir.rel), gi.name)); }
        catch (e) { failNote('checkpoint.links.gitignore', e); return { list: [], kept: [], negs: [function () { return true; }] }; }   // unread: prune nothing below
        const own = parsePlainIgnores(text, dir.rel);
        if (own.negs.length || own.nul) ignoreNotes.push({ path: dir.rel ? dir.rel + '/' + gi.name : gi.name, negation: own.negs.length > 0, nul: own.nul });
        if (own.list.length || own.negs.length) rules = { list: rules.list.concat(own.list), kept: rules.kept, negs: rules.negs.concat(own.negs) };
      }
      return withTarget(rules, dir.rel);
    }
    // the target's own .gitignore text in folder rel, if a rewind has one there, added as kept rules and negations
    function withTarget(rules, rel) {
      const theirs = targetRules ? targetRules.get(foldPath(rel)) : null;
      if (theirs == null) return rules;
      const t = parsePlainIgnores(theirs, rel);
      return t.list.length || t.negs.length ? { list: rules.list, kept: rules.kept.concat(t.list), negs: rules.negs.concat(t.negs) } : rules;
    }
    // the walk, breadth-first from `level`; a folder a plain rule of the work tree prunes waits in ownPruned for Git's
    // own answer (below)
    const ownPruned = [];
    async function walkFrom(level) {
      while (level.length && !refusal) {
        const listed = [];
        for (let i = 0; i < level.length && !refusal; i += SCAN_CONCURRENCY) {
          await Promise.all(level.slice(i, i + SCAN_CONCURRENCY).map(async function (dir) {
            const listing = await listOne(dir.rel, true);
            if (listing) { walkListed.add(foldPath(dir.rel)); listed.push({ dir: dir, listing: listing, rules: await rulesIn(dir, listing) }); }
          }));
          overTime();
        }
        if (refusal) break;
        // EMBEDDED REPOSITORIES: the folders of this level that hold a `.git`, asked about in one go; a folder Git could not
        // answer for refuses the walk (undo review 3: answered "none", the walk entered a clone another walk skipped)
        const asked = listed.filter(function (x) { return x.dir.rel && x.listing.hasGit; }).map(function (x) { return x.dir.rel; });
        const answer = asked.length && nestedOf ? await nestedOf(asked) : [];
        if (!answer) { refuse('Git could not say which of its folders are embedded repositories'); break; }
        const nested = new Set(answer.map(foldPath));
        if (overTime()) break;
        const next = [];
        const enter = function (c) {
          if (c.depth > scanLimits.maxDepth) { refuse('its folders nest deeper than ' + scanLimits.maxDepth + ' levels'); return false; }
          next.push(c);
          return true;
        };
        for (const x of listed) {
          const dir = x.dir;
          if (nested.has(foldPath(dir.rel))) { nestedDirs.push(dir.rel); nestedSet.add(foldPath(dir.rel)); continue; }
          record(dir.rel, x.listing);
          rulesOf.set(foldPath(dir.rel), x.rules);
          for (const v of x.listing.byName.values()) {
            const childRel = dir.rel ? dir.rel + '/' + v.name : v.name;
            // a FILE only the target's rules name is kept out of the capture like such a folder (undo review 2: its undo
            // took the person's ignored .env and its reset deleted it)
            if (v.kind === 'file') { if (keptFile(x.rules, dir.rel, childRel, v.name)) keptOut.push(childRel); continue; }
            if (v.kind !== 'dir') continue;
            const by = pruneBy(x.rules, dir.rel, childRel, v.name);
            if (by === 'own') { ownPruned.push({ rel: childRel, depth: dir.depth + 1, rules: x.rules }); continue; }
            if (by) {
              prunedDirs.push(childRel);
              keptOut.push(childRel);                     // no rule of the work tree names it as spelled: Git is told to leave it out
              continue;
            }
            if (!enter({ rel: childRel, depth: dir.depth + 1, rules: x.rules })) break;
          }
          if (refusal) break;
        }
        level = next;
      }
    }
    let start = [{ rel: '', depth: 0, rules: { list: [], kept: [], negs: [] } }];
    while (start.length && !refusal) {
      await walkFrom(start);
      start = [];
      const ask = ownPruned.splice(0);
      if (refusal || !ask.length) break;
      // GIT'S OWN ANSWER for every folder a plain rule of the work tree prunes, in one go (check-ignore, opts.ignored): one
      // Git does not ignore is entered, so no link in it is missed (undo review 2: a negation in a `.GITIGNORE`, or one
      // holding a NUL, re-included a node_modules the walk pruned; the capture read through a junction there and the
      // reset deleted through it). Without opts.ignored the walk goes by its own reading
      const ignored = ignoredOf ? await ignoredOf(ask.map(function (x) { return x.rel; })) : null;
      if (ignoredOf && !ignored) { refuse('Git could not say which folders it ignores'); break; }
      for (const x of ask) {
        if (!ignored || ignored.has(x.rel)) prunedDirs.push(x.rel);
        else if (x.depth > scanLimits.maxDepth) { refuse('its folders nest deeper than ' + scanLimits.maxDepth + ' levels'); break; }
        else start.push(x);
      }
    }
    if (refusal) return { ok: false, reason: refusal };
    links.sort(function (a, b) { return byText(a.path, b.path); });
    prunedDirs.sort(byText);
    keptOut.sort(byText);
    nestedDirs.sort(byText);
    gitLinks.sort(byText);
    gitFolders.sort(byText);
    gitFiles.sort(byText);
    // -> { link, spelled } (a component is a link) | { dir } (the whole path is a plain folder, on-disk names) | null
    async function walkPath(p) {
      const parts = String(p || '').split('/');
      let rel = '';
      for (let i = 0; i < parts.length; i++) {
        const listing = listings.get(rel) || await listOne(rel, false);
        if (!listing) return null;
        const v = listing.byName.get(parts[i]) || listing.byFold.get(foldName(parts[i]));
        if (!v) return null;
        const here = rel ? rel + '/' + v.name : v.name;
        if (v.kind === 'link') return { link: here, spelled: parts.slice(0, i + 1).join('/') };
        if (v.kind !== 'dir') return null;
        rel = here;
      }
      return { dir: rel };
    }
    async function linkOnPath(p) { const at = await walkPath(p); return at && at.link ? at : null; }
    async function entryAt(p) {
      const parts = String(p || '').split('/');
      let rel = '';
      for (let i = 0; i < parts.length; i++) {
        const listing = listings.get(rel) || await listOne(rel, false);
        if (!listing) return null;
        const v = listing.byName.get(parts[i]) || (foldCase ? listing.byFold.get(foldName(parts[i])) : null);
        if (!v) return null;
        const here = rel ? rel + '/' + v.name : v.name;
        if (i === parts.length - 1) return { kind: v.kind, rel: here };
        if (v.kind !== 'dir') return null;
        rel = here;
      }
      return null;
    }
    // the folders below the root on p's folder chain, p itself when it is a plain folder, whose listing holds a `.git`
    // entry of any kind (a folder, a file, a link), on-disk spelling, outermost first; walked like entryAt, never
    // through a link
    async function gitHolders(p) {
      const parts = String(p || '').split('/'), out = [];
      let rel = '';
      for (let i = 0; i <= parts.length; i++) {
        const listing = listings.get(rel) || await listOne(rel, false);
        if (!listing) return out;
        if (rel && listing.hasGit) out.push(rel);
        if (i === parts.length) return out;
        const v = listing.byName.get(parts[i]) || (foldCase ? listing.byFold.get(foldName(parts[i])) : null);
        if (!v || v.kind !== 'dir') return out;
        rel = rel ? rel + '/' + v.name : v.name;
      }
      return out;
    }
    // what the folder rel (on-disk spelling) holds now, through the same listings: { count } | null (none there)
    async function contents(rel) {
      const listing = listings.get(rel) || await listOne(rel, false);
      return listing ? { count: listing.byName.size } : null;
    }
    async function linksBelow(top) {
      const found = [];
      let level = [String(top)];
      for (let depth = 0; level.length && !refusal; depth++) {
        if (depth > scanLimits.maxDepth) { refuse('its folders nest deeper than ' + scanLimits.maxDepth + ' levels'); break; }
        const next = [];
        for (let i = 0; i < level.length && !refusal; i += SCAN_CONCURRENCY) {
          await Promise.all(level.slice(i, i + SCAN_CONCURRENCY).map(async function (rel) {
            const listing = listings.get(rel) || await listOne(rel, false);
            if (!listing) return;
            for (const v of listing.byName.values()) {
              const p = rel ? rel + '/' + v.name : v.name;
              if (v.kind === 'link' || (v.kind === 'git' && v.linkKind)) found.push(p);
              else if (v.kind === 'dir' || (v.kind === 'git' && v.gitFolder)) next.push(p);   // a real `.git` too
            }
          }));
          overTime();
        }
        level = next;
      }
      return refusal ? null : found.sort(byText);
    }
    // the header's spelledApart: through the walk's listings, never through a link, on demand only below a folder it did not
    // enter (restoreLinkConflicts has listed those for these paths, and afterReset counts them)
    async function spelledApart(p) {
      const parts = String(p || '').split('/');
      let rel = '';
      for (let i = 0; i < parts.length; i++) {
        const listing = listings.get(rel) || await listOne(rel, true);
        if (!listing) return null;
        const v = listing.byName.get(parts[i]) || listing.byFold.get(foldName(parts[i]));
        // no listing shows that name in either fold: one the file system answers for all the same it reads otherwise than here
        if (!v) return holdsNonAscii(parts[i]) && await lstatAsync(pathMod.join(absOf(rel), parts[i])).then(function () { return true; }, function () { return false; }) ? { have: '', want: parts.slice(0, i + 1).join('/') } : null;
        const here = rel ? rel + '/' + v.name : v.name;
        if (gitFold(v.name) !== gitFold(parts[i])) return { have: here, want: parts.slice(0, i + 1).join('/') };
        if (v.kind !== 'dir') return null;
        rel = here;
      }
      return null;
    }
    // the header's aliasOn
    async function aliasOn(p) {
      const parts = String(p || '').split('/');
      for (let i = 0; i < parts.length; i++) {
        if (!SHORT_NAME_RE.test(parts[i])) continue;
        const q = parts.slice(0, i + 1).join('/');
        if (await entryAt(q)) continue;
        if (await lstatAsync(pathMod.join(workTree, q)).then(function () { return true; }, function () { return false; })) return q;
      }
      return '';
    }
    // the outermost folder the reset makes on p's chain that the walk would prune (the header's prunedOnChain) | ''
    function prunedOnChain(p) {
      const parts = String(p || '').split('/');
      let rel = '', rules = rulesOf.get(''), made = false;
      if (!rules) return '';
      for (let i = 0; i < parts.length - 1; i++) {     // the folders above p: p itself is what the reset writes
        const name = parts[i], childRel = rel ? rel + '/' + name : name;
        if (!made) {
          const listing = listings.get(rel);
          const v = listing && (listing.byName.get(name) || (foldCase ? listing.byFold.get(foldName(name)) : null));
          if (v && v.kind === 'dir') {
            const here = rel ? rel + '/' + v.name : v.name, below = rulesOf.get(foldPath(here));
            if (!below) return '';                      // pruned or embedded: what it holds is listed with it
            rel = here; rules = below;
            continue;
          }
          if (v && v.kind !== 'file') return '';        // a link or a `.git` on the path: the checks refuse that rewind
          made = true;                                  // nothing there, or a file the reset replaces with the folder
        }
        if (pruneBy(rules, rel, childRel, name)) return childRel;
        rules = withTarget(rules, childRel);            // a folder made by the reset holds only the target's .gitignore
        rel = childRel;
      }
      return '';
    }
    // the header's afterReset
    async function afterReset(writes, removes, made, prunedMade, undoPaths) {
      const parentOf = function (p) { const i = String(p).lastIndexOf('/'); return i < 0 ? '' : String(p).slice(0, i); };
      const added = new Map(), removed = new Map(), replaced = new Set();   // folded folder -> entries the reset adds | folded file -> on-disk rel
      const bump = function (dir) { const k = foldPath(dir); added.set(k, (added.get(k) || 0) + 1); };
      for (const r of removes) {
        const at = await entryAt(r);
        if (refusal) return null;
        if (at && at.kind === 'file') removed.set(foldPath(at.rel), at.rel);
      }
      for (const w of writes) {
        const at = await entryAt(w);
        if (refusal) return null;
        // a new entry; a file there now is written over, unless the reset deletes it first (a case-only rename)
        if (!at || (at.kind === 'file' && removed.has(foldPath(at.rel)))) bump(parentOf(w));
        else if (at.kind === 'dir') replaced.add(foldPath(at.rel));  // a folder the file replaces, with all it holds
      }
      const madeSet = new Set(made.map(foldPath));
      for (const m of made) bump(parentOf(m));
      // the folders the reset empties (Git removes a folder once it has deleted all it held): deepest first, a folder above
      // a deleted file that held something and holds nothing else now, nothing written into it
      const writeAbove = new Set();
      for (const w of writes) for (const a of ancestorsOf(w)) writeAbove.add(foldPath(a));
      const cand = new Map();
      for (const rel of removed.values()) for (const a of ancestorsOf(rel)) if (!cand.has(foldPath(a))) cand.set(foldPath(a), a);
      const emptied = new Set();
      for (const d of Array.from(cand.values()).sort(function (a, b) { return b.split('/').length - a.split('/').length; })) {
        const k = foldPath(d);
        if (writeAbove.has(k) || atOrBelowAny(k, replaced)) continue;
        const listing = listings.get(d) || await listOne(d, false);
        if (refusal) return null;
        if (!listing || !listing.byName.size) continue;
        let all = true;
        for (const v of listing.byName.values()) {
          const e = foldPath(d + '/' + v.name);
          if (!((v.kind === 'file' && removed.has(e)) || (v.kind === 'dir' && emptied.has(e)))) { all = false; break; }
        }
        if (all) emptied.add(k);
      }
      const gone = function (k) { return emptied.has(k) || atOrBelowAny(k, replaced); };
      // a folder's entries after the reset: its listing (none for a folder the reset makes), less what the reset deletes
      // in it, plus what it adds
      const countAfter = function (rel, listing) {
        let n = listing ? listing.count : 0;
        if (listing) {
          for (const v of listing.byName.values()) {
            const e = foldPath(rel ? rel + '/' + v.name : v.name);
            if ((v.kind === 'file' && removed.has(e)) || (v.kind === 'dir' && emptied.has(e))) n--;
          }
        }
        return n + (added.get(foldPath(rel)) || 0);
      };
      let total = 0;
      // the walk: every folder it listed that is still there, and every folder the reset makes inside one it enters that
      // no rule prunes
      for (const [rel, listing] of listings) {
        const k = foldPath(rel);
        if (walkListed.has(k) && !gone(k)) total += countAfter(rel, listing);
      }
      const prunedMadeSet = new Set(prunedMade.map(foldPath));
      const enteredAfter = function (rel) {
        for (let k = foldPath(rel); ; k = parentOf(k)) {
          if (!k || rulesOf.has(k)) return true;             // the root, or a folder the walk enters now (and its parents)
          if (!madeSet.has(k) || prunedMadeSet.has(k)) return false;
        }
      };
      for (const m of made) if (enteredAfter(m) && !atOrBelowAny(foldPath(m), prunedMadeSet)) total += countAfter(m, null);
      // the checks: every folder on the way to a path below one the walk does not enter (a pruned folder, one the reset makes
      // that a rule prunes, inside an embedded repository; a link is never followed), as it stands after the reset
      const roots = new Set(prunedDirs.concat(prunedMade).map(foldPath)), inside = new Set(nestedDirs.map(foldPath));
      const onDemand = new Set();
      for (const p of undoPaths) {
        for (const a of ancestorsOf(p)) {
          const k = foldPath(a);
          if (onDemand.has(k)) continue;
          onDemand.add(k);
          if (!atOrBelowAny(k, roots) && !(atOrBelowAny(k, inside) && !inside.has(k))) continue;
          if (gone(k)) continue;
          if (madeSet.has(k)) { total += countAfter(a, null); continue; }
          const at = await entryAt(a);
          if (refusal) return null;
          if (!at || at.kind !== 'dir') continue;          // nothing there, a file or a link: no folder to list
          const listing = listings.get(at.rel) || await listOne(at.rel, false);
          if (refusal) return null;
          if (listing) total += countAfter(at.rel, listing);
        }
      }
      return total;
    }
    // the header's caseRefusal
    async function caseRefusal(writes, removes, opts) {
      const gitlinkUnder = opts && typeof opts.gitlinkUnder === 'function' ? opts.gitlinkUnder : null;
      const gitlinkBack = opts && typeof opts.gitlinkBack === 'function' ? opts.gitlinkBack : null;
      const rewrites = (opts && opts.rewrites) || [];
      const lettered = function (n) { return /[A-Za-z]/.test(n); };
      const parentOf = function (p) { const i = String(p).lastIndexOf('/'); return i < 0 ? '' : String(p).slice(0, i); };
      const childOf = function (rel, name) { return rel ? rel + '/' + name : name; };
      const outside = function (rel) { return !inNested(rel) && !inGitFolder(rel); };
      // what the reset deletes (folded path -> on-disk rel): files, and the empty folder of each gitlink it drops, which Git removes too; a
      // folder that stands where it deletes a gitlink, or writes a gitlink or a FILE, changes the entries of the folder above it (undo review 10);
      // respelled: the first path in play that a tree spells otherwise than the disk (SPELLED, below)
      const removed = new Map(), dropped = new Map(), changedBy = [];
      let respelled = null;
      for (const r of removes) {
        const at = await entryAt(r);
        if (refusal) return null;
        if (at && !respelled && at.rel !== String(r)) respelled = { have: at.rel, want: String(r), back: true };
        if (at && at.kind === 'file') removed.set(foldPath(at.rel), at.rel);
        else if (at && at.kind === 'dir') {
          const listing = listings.get(at.rel) || await listOne(at.rel, false);
          if (refusal) return null;
          if (listing && !listing.byName.size) dropped.set(foldPath(at.rel), at.rel);
          changedBy.push(parentOf(at.rel));
        }
      }
      const writeOn = new Set(), writeAt = new Set();     // folded: every write and the folders above it / every write
      for (const w of writes) { writeAt.add(foldPath(w)); writeOn.add(foldPath(w)); for (const a of ancestorsOf(w)) writeOn.add(foldPath(a)); }
      // whether anything but a folder stands at any depth below the folder rel: one that holds only folders that hold nothing no capture records either
      const holdsFile = async function (rel) {
        const listing = listings.get(rel) || await listOne(rel, false);
        if (!listing) return false;
        for (const v of listing.byName.values()) if (v.kind !== 'dir' || await holdsFile(childOf(rel, v.name))) return true;
        return false;
      };
      // the entries the reset adds to a folder that stands now (on-disk rel -> names): a write's first component no listing holds, or a file
      // there the reset deletes first (a case-only rename, or a FILE it makes a folder of); the folders it makes below that one (folded ->
      // { rel, names: what it will hold }); each folder that holds no file where it writes a FILE or a gitlink (folded -> rel); and, where Git stops
      // if it cannot (undo review 11: STOPS, below), each folder that holds one where it writes a FILE (swapDirs) and each FILE it makes a folder of (swapFiles)
      const added = new Map(), made = new Map(), atEmpty = new Map(), swapDirs = [], swapFiles = new Set();
      for (const w of writes) {
        const parts = String(w).split('/');
        let rel = '';
        for (let i = 0; i < parts.length; i++) {
          const listing = listings.get(rel) || await listOne(rel, false);
          if (refusal) return null;
          if (!listing) break;
          const v = listing.byName.get(parts[i]) || (foldCase ? listing.byFold.get(foldName(parts[i])) : null);
          const here = v ? childOf(rel, v.name) : '';
          if (!v || (v.kind === 'file' && removed.has(foldPath(here)))) {
            if (!added.has(rel)) added.set(rel, new Set());
            added.get(rel).add(parts[i]);
            if (v && i < parts.length - 1) swapFiles.add(here);
            for (let j = i; j < parts.length - 1; j++) {
              const m = childOf(rel, parts.slice(i, j + 1).join('/')), mk = foldPath(m);
              if (!made.has(mk)) made.set(mk, { rel: m, names: new Set() });
              made.get(mk).names.add(parts[j + 1]);
            }
            break;
          }
          const spelledSo = !respelled && v.name !== parts[i] ? { have: here, want: parts.slice(0, i + 1).join('/'), back: false } : null;
          if (v.kind === 'dir' && i === parts.length - 1) {   // a FILE, or a gitlink, where a folder stands
            changedBy.push(rel);
            const at = listings.get(here) || await listOne(here, false);
            if (refusal) return null;
            const files = at ? await holdsFile(here) : false;
            if (refusal) return null;
            if (files && outside(here)) { swapDirs.push(here); break; }   // a FILE: that folder goes, however it is spelled
            if (at && !files) atEmpty.set(foldPath(here), here);
            if (spelledSo) respelled = spelledSo;
            break;
          }
          if (spelledSo) respelled = spelledSo;
          if (v.kind !== 'dir') break;                    // written over in place
          rel = here;
        }
      }
      for (const p of rewrites) {
        if (respelled) break;
        const at = await entryAt(p);
        if (refusal) return null;
        if (at && at.rel !== String(p)) respelled = { have: at.rel, want: String(p), back: false };
      }
      // the folders the reset empties, deepest first (Git removes a folder once it has deleted all it held): as afterReset, and a gitlink's
      // empty folder it drops is gone too
      const cand = new Map();
      for (const rel of Array.from(removed.values()).concat(Array.from(dropped.values()))) for (const a of ancestorsOf(rel)) if (!cand.has(foldPath(a))) cand.set(foldPath(a), a);
      const emptied = new Set();
      const goneDir = function (e) { return emptied.has(e) || dropped.has(e); };
      for (const d of Array.from(cand.values()).sort(function (a, b) { return b.split('/').length - a.split('/').length; })) {
        const k = foldPath(d);
        if (writeOn.has(k)) continue;
        const listing = listings.get(d) || await listOne(d, false);
        if (refusal) return null;
        if (!listing || !listing.byName.size) continue;
        let all = true;
        for (const v of listing.byName.values()) {
          const e = foldPath(childOf(d, v.name));
          if (!((v.kind === 'file' && removed.has(e)) || (v.kind === 'dir' && goneDir(e)))) { all = false; break; }
        }
        if (all) emptied.add(k);
      }
      // and each folder where it writes a FILE, with every folder below it: entry.c's remove_subtree deletes what it holds before the FILE is written
      const swapped = new Map();                          // folded -> on-disk rel
      for (const level = swapDirs.slice(); level.length;) {
        const d = level.pop(), listing = listings.get(d) || await listOne(d, false);
        if (refusal) return null;
        swapped.set(foldPath(d), d);
        if (listing) for (const v of listing.byName.values()) if (v.kind === 'dir') level.push(childOf(d, v.name));
      }
      const mustGo = function (k) { return emptied.has(k) || swapped.has(k); };
      // the folders whose entries change (the header's caseRefusal), and the names one holds after the reset
      const changed = new Map();
      const change = function (rel) { if (!changed.has(foldPath(rel))) changed.set(foldPath(rel), rel); };
      for (const rel of added.keys()) change(rel);
      for (const rel of removed.values()) change(parentOf(rel));
      for (const k of emptied) change(parentOf(cand.get(k)));
      for (const rel of changedBy) change(rel);
      const afterOf = function (rel, listing) {
        const after = [];
        for (const v of listing.byName.values()) {
          const e = foldPath(childOf(rel, v.name));
          if (!((v.kind === 'file' && removed.has(e)) || (v.kind === 'dir' && goneDir(e)))) after.push(v.name);
        }
        for (const n of (added.get(rel) || [])) after.push(n);
        return after;
      };
      const checked = [];                                 // [k, rel, listing, after, gone]: each folder whose entries change, as it stands now
      for (const [k, rel] of changed) {
        if ((k && atOrBelowAny(k, writeAt)) || inNested(rel) || inGitFolder(rel)) continue;   // replaced by what the reset writes there, or never written
        const listing = listings.get(rel);
        if (!listing) return { dir: rel, why: 'unasked' };
        const after = afterOf(rel, listing);
        checked.push([k, rel, listing, after, emptied.has(k) || (!rel && !after.length)]);
      }
      // LETTERS: a folder that holds something before the reset and after it, a name with a letter A-Z on one side only
      for (const [, rel, listing, after, gone] of checked) {
        if (!gone && listing.byName.size && after.length && Array.from(listing.byName.keys()).some(lettered) !== after.some(lettered)) return { dir: rel, why: 'letters' };
      }
      // PARTIAL (undo review 11): a folder Git must remove (one the reset empties, one where it writes a FILE, or the root it leaves holding nothing)
      // that holds a name with no letter A-Z, unless that name is all it holds and is a file or a folder that goes too. Git leaves a file another
      // program holds open (it only warns: an incomplete rewind), and a folder that is another program's working folder or read-only, so such a
      // folder can stand holding what Git left, and its undo, writing the rest back beside it, could not ask it (UNASKED) or would find it
      // holding names with no letter on one side only (LETTERS), on every try
      const goingNow = checked.filter(function (c) { return c[4]; }).map(function (c) { return c[1]; }).concat(Array.from(swapped.values()));
      for (const rel of goingNow) {
        const listing = listings.get(rel);
        if (!listing || !listing.byName.size) continue;
        const names = Array.from(listing.byName.values()), odd = names.find(function (v) { return !lettered(v.name); });
        if (!odd || (names.length === 1 && (odd.kind === 'file' || (odd.kind === 'dir' && mustGo(foldPath(childOf(rel, odd.name))))))) continue;
        return { dir: rel, why: 'partial', name: childOf(rel, odd.name) };
      }
      // U (undo review 11): the folders that hold nothing which the reset writes into (EMPTY, below), those that hold no file where it writes a FILE or a gitlink (AT),
      // and each folder that holds only such: its undo empties or deletes every one of them, and Git removes the folders that leaves holding
      // nothing, so the folder above the top of each chain of them holds, after its undo, its names less those
      const uMember = new Map(), uHeld = new Map();       // folded -> on-disk rel: a folder of U the reset writes into or at / one holding only those
      for (const [k, rel, listing] of checked) if (!listing.byName.size) uMember.set(k, rel);
      for (const [k, rel] of atEmpty) if (outside(rel)) uMember.set(k, rel);
      const inU = function (k) { return uMember.has(k) || uHeld.has(k); };
      const ups = new Map();
      for (const rel of uMember.values()) if (rel) for (const a of [''].concat(ancestorsOf(rel))) ups.set(foldPath(a), a);
      for (let grew = true; grew;) {
        grew = false;
        for (const [kp, p] of ups) {
          const l = listings.get(p);
          if (inU(kp) || !l || !l.byName.size) continue;
          if (Array.from(l.byName.keys()).every(function (n) { return inU(foldPath(childOf(p, n))); })) { uHeld.set(kp, p); grew = true; }
        }
      }
      const topOf = function (rel) { let top = rel; while (top && inU(foldPath(parentOf(top)))) top = parentOf(top); return top; };   // '': up to the root
      // the folder above `top` when it holds besides its folders of U no name with a letter A-Z (its undo would leave it so), else null
      const unlettered = function (top) {
        const p = parentOf(top), up = listings.get(p);
        if (!up) return p;
        return Array.from(up.byName.keys()).some(function (n) { return lettered(n) && !inU(foldPath(childOf(p, n))); }) ? null : p;
      };
      const tAsk = [];                                    // { rel: as the target spells it, '' its whole tree; dir; why; at }: its gitlinks, asked below
      // UNASKED: one that holds something now and was not asked, unless the reset empties it; EMPTY: one that holds nothing now, which the reset
      // writes into, the folder above the top of its chain in U holding besides them a name with a letter A-Z; where that chain reaches the root,
      // the whole target counts as written there
      for (const [k, rel, listing, , gone] of checked) {
        if (listing.byName.size) { if (!gone && !askedDirs.has(k)) return { dir: rel, why: 'unasked' }; continue; }
        const top = topOf(rel), p = top ? unlettered(top) : null;
        if (p != null) return { dir: rel, why: 'empty', detail: 'parent', name: p };
        tAsk.push({ rel: top ? rel : '', dir: rel, why: 'empty' });
      }
      // AT (undo review 11): a folder that holds no file where the reset writes a FILE (Git removes the folder for it) or a gitlink (Git leaves it as
      // the gitlink's folder): its undo deletes the one and drops the other, Git removing that folder, and no capture made it again. So, as EMPTY: the
      // folder above the top of its chain in U holds besides them a name with a letter A-Z, and where that chain reaches the root the target
      // records no gitlink anywhere (its undo would leave the root holding nothing: ROOT LEFT EMPTY)
      for (const rel of atEmpty.values()) {
        if (!outside(rel)) continue;
        const top = topOf(rel), p = top ? unlettered(top) : null;
        if (p != null) return { dir: rel, why: 'empty', at: true, detail: 'parent', name: p };
        if (!top) tAsk.push({ rel: '', dir: rel, why: 'empty', at: true });
      }
      // ITS UNDO'S OWN (undo review 11): what that undo counts on Git removing, every folder the reset makes and every folder of U but those it writes
      // at, as PARTIAL and STANDING (below) ask it of that undo: no name with no letter A-Z there beside another, and no gitlink the target records there
      const undoGone = Array.from(made.values());
      for (const [k, rel] of uMember) if (!atEmpty.has(k)) undoGone.push({ rel: rel, names: added.get(rel) || [] });
      for (const rel of uHeld.values()) undoGone.push({ rel: rel, names: afterOf(rel, listings.get(rel)) });
      for (const g of undoGone) {
        const names = Array.from(g.names), odd = names.find(function (n) { return !lettered(n); });
        if (odd && names.length > 1) return { dir: g.rel, why: 'partial', undo: true, name: childOf(g.rel, odd) };
      }
      for (const m of made.values()) {
        const pk = foldPath(parentOf(m.rel));
        if (!made.has(pk) && !atOrBelowAny(foldPath(m.rel), uMember) && !atOrBelowAny(foldPath(m.rel), uHeld)) tAsk.push({ rel: m.rel, dir: m.rel, why: 'made' });
      }
      for (const rel of uHeld.values()) if (rel && !inU(foldPath(parentOf(rel)))) tAsk.push({ rel: rel, dir: rel, why: 'made' });
      // ROOT LEFT EMPTY: its undo writes into a folder that holds nothing, so the reset may drop no gitlink there (EMPTY, above)
      const rootListing = listings.get('');
      const rootLeftEmpty = !!(rootListing && rootListing.byName.size && !afterOf('', rootListing).length);
      if (dropped.size && rootLeftEmpty) return { dir: '', why: 'rootEmpty', name: Array.from(dropped.values())[0] };
      // CASE APART: a folder that reads case apart, unless the reset deletes every entry it holds, each spelled as it stands at every component
      // of its path, and writes nothing at or below it (so Git removes it: HELD, below, asks that it can)
      const dueExact = new Set(removes.map(String));
      const emptiedExactly = function (rel) {
        const k = foldPath(rel), listing = listings.get(rel);
        if ((rel ? writeOn.has(k) : writes.length > 0) || !listing || !listing.byName.size) return false;
        for (const v of listing.byName.values()) {
          const p = childOf(rel, v.name);
          if (v.kind === 'file' ? !dueExact.has(p) : (v.kind !== 'dir' || !emptiedExactly(p))) return false;
        }
        return true;
      };
      const exempt = [];
      for (const a of apart) {
        if (!outside(a.rel)) continue;                    // Git never reads there, and a rewind writes and deletes nothing there
        if (!emptiedExactly(a.rel)) return { dir: a.rel, why: 'apart', name: a.name, flipped: a.flipped };
        exempt.push(a.rel);
      }
      // SPELLED (undo review 11): every path the reset deletes or writes is spelled as the disk spells each component that stands, but a file it
      // deletes first (a case-only rename between the two trees). Git keeps the spelling a path first had (core.ignorecase), so a name renamed in
      // another case since stays so in every capture: its undo brought Src/x.txt back where src/x.txt stood, or, src left standing, was refused
      if (respelled) return { dir: respelled.have, why: 'spelled', want: respelled.want, back: respelled.back };
      // TWO SPELLINGS (undo review 11): no two of the paths the reset writes spell one name two ways Git reads as one, which no disk asks where it makes
      // that folder: it would write one through the other's spelling, which its undo would meet as SPELLED (what it deletes, SPELLED has asked)
      const spelledAs = new Map();
      for (const w of writes) {
        for (const q of ancestorsOf(w).concat([String(w)])) {
          const g = gitFold(q), first = spelledAs.get(g);
          if (first === undefined) spelledAs.set(g, q);
          else if (first !== q) return { dir: '', why: 'twins', name: first, other: q };
        }
      }
      // the target's gitlinks where EMPTY, AT and ITS UNDO'S OWN ask, one folder at a time; a listing the runner's limit cuts off is no answer
      for (const t of tAsk) {
        const linked = gitlinkUnder ? await gitlinkUnder(t.rel) : null;
        if (linked !== false) return { dir: t.dir, why: t.why, at: !!t.at, whole: !t.rel && !!t.dir, detail: linked ? 'gitlink' : 'unlisted' };
      }
      // STANDING (undo review 11): a folder Git must remove can stand (another program's working folder; a read-only folder, whose attribute Git
      // for Windows' rmdir never clears) holding nothing, and its undo writes into it all the reset deleted there, which EMPTY asks of that undo. So the
      // pre-restore tree's gitlinks, below each such folder no other holds, or all of it where the reset leaves the root holding nothing (its undo
      // writes into that root, as into a folder that holds nothing): what that undo's EMPTY will ask of Git
      const tops = [];
      for (const [k, rel] of cand) if (emptied.has(k) && outside(rel) && !mustGo(foldPath(parentOf(rel)))) tops.push(rel);
      for (const rel of swapped.values()) if (!mustGo(foldPath(parentOf(rel)))) tops.push(rel);
      for (const rel of rootLeftEmpty ? [''] : tops) {
        const linked = gitlinkBack ? await gitlinkBack(rel) : null;
        if (linked !== false) return { dir: rel, why: 'standing', detail: linked ? 'gitlink' : 'unlisted' };
      }
      // HELD (undo review 11): a folder that reads case apart which the reset empties exactly (CASE APART's exception) stands, reading so, where
      // Git leaves in it a file another program holds open or a folder that is another program's working folder or read-only, and its undo
      // writing into it is refused on every try. Each file and folder below it is asked, as late as the checks go (heldBelow)
      for (const rel of exempt) {
        if (exempt.some(function (o) { return o !== rel && (!o || atOrBelow(rel, foldPath(o))); })) continue;   // asked with the folder holding it
        const held = await heldBelow(rel, false);
        if (refusal) return null;
        if (held) return { dir: rel, why: 'held', name: held };
      }
      // STOPS (undo review 11): where the reset writes a FILE at a folder or makes a folder of a FILE, Git cannot go on if that folder or FILE, or
      // anything below it, will not go: unlike a deletion it only warns about, it stops there (remove_subtree, create_directories), every deletion
      // done and the writes after that path not, a state no check above was made for: a folder left holding only names with no letter A-Z, its
      // lettered name deleted and the one to come never written, whose undo was refused on every try. Asked the same way, as late as the checks go
      for (const rel of swapDirs.concat(Array.from(atEmpty.values()))) {
        if (!outside(rel)) continue;
        const held = await heldBelow(rel, true);
        if (refusal) return null;
        if (held) return { dir: rel, why: 'stops', name: held };
      }
      for (const rel of swapFiles) if (winPaths && await inUse(absOf(rel), false)) return { dir: rel, why: 'stops', name: rel };
      // IN USE (undo review 12): every file the reset deletes or writes over, asked the same way, as late as the checks go. Git only warns of a file it
      // cannot delete, the rewind left incomplete with that file standing, where the target's rules, now on disk, ignore it for its undo, which was
      // refused on every try; and it stops at a file it cannot write over, its index left as the capture staged it while the work tree holds the
      // target's, which no check of its undo was made for (a case-only rename the undo met as SPELLED, a folder of the target's it took for one no
      // capture took). So no such file may be in use: the rewind is refused until it is let go
      if (winPaths) {
        const asked = Array.from(removed.values()).map(function (rel) { return { rel: rel, over: false }; });
        for (const p of rewrites) {
          const at = await entryAt(p);
          if (refusal) return null;
          if (at && at.kind === 'file') asked.push({ rel: at.rel, over: true });
        }
        for (let i = 0; i < asked.length; i += 32) {
          const busy = await Promise.all(asked.slice(i, i + 32).map(function (f) { return inUse(absOf(f.rel), false).then(function (u) { return u ? f : null; }); }));
          const held = busy.find(Boolean);
          if (held) return { dir: held.rel, why: 'inuse', name: held.rel, over: held.over };
        }
      }
      return null;
    }
    // the header's heldBelow
    async function heldBelow(rel, own) {
      if (!winPaths) return '';                         // POSIX deletes what another program has open
      if (own && await inUse(absOf(rel), true)) return rel;
      const level = [rel];
      while (level.length) {
        const d = level.pop(), listing = listings.get(d) || await listOne(d, false);
        if (refusal) return '';
        if (!listing) return d || '.';
        for (const v of listing.byName.values()) {
          const p = d ? d + '/' + v.name : v.name;
          if (v.kind !== 'file' && v.kind !== 'dir') return p;   // the checks before it hold none such: no answer
          if (await inUse(absOf(p), v.kind === 'dir')) return p;
          if (v.kind === 'dir') level.push(p);
        }
      }
      return '';
    }
    return { ok: true, links: links, gitLinks: gitLinks, gitFolders: gitFolders, gitFiles: gitFiles, prunedDirs: prunedDirs,
      keptOut: keptOut, nestedDirs: nestedDirs, walkPath: walkPath, linkOnPath: linkOnPath, entryAt: entryAt, gitHolders: gitHolders, contents: contents, linksBelow: linksBelow,
      spelledApart: spelledApart, aliasOn: aliasOn, prunedOnChain: prunedOnChain, afterReset: afterReset, caseRefusal: caseRefusal, ignoreNotes: function () { return ignoreNotes.slice(); },
      foldedTwo: function () { return foldedTwo; }, attributeFiles: function () { return attributeFiles.slice(); },
      caseTwins: function () {
        let first = null;
        for (const t of twins.values()) if (!inNested(t.rel) && !inGitFolder(t.rel) && (!first || byText(t.rel, first.rel) < 0)) first = t;
        return first;
      },
      count: function () { return entries; }, refusal: function () { return refusal; } };
  }
  return { scanTree: scanTree, ruleLines: ruleLines, plainRule: plainRule };
}

module.exports = { createTreeScanner: createTreeScanner };
