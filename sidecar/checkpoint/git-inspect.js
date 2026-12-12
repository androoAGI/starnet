/* sidecar/checkpoint/git-inspect.js — output-limit-safe shadow-Git inspection, embedded-repo detection, and ignore-rule checks.
   Extracted from sidecar/checkpoint-store.js (Wave 2J). Zero direct fs writes: pathspec writes ride ctx.writePathspec. */
'use strict';

function createGitInspector(ctx) {
  const { fs, pathMod, cp, failNote, lstatAsync, readText, foldCase, foldPath, ancestorsOf,
    atOrBelow, atOrBelowAny, holdsNonAscii, UNFOLDED_SPECS, ruleLines, plainRule, writePathspec } = ctx;
  // a path as Git prints it with core.quotePath=false (quote.c quote_c_style): raw, unless it holds `"`, `\` or a control
  // character, then double-quoted with C escapes (\a \b \t \n \v \f \r, else three-digit octal)
  const C_ESCAPES = { 7: 'a', 8: 'b', 9: 't', 10: 'n', 11: 'v', 12: 'f', 13: 'r' };
  function gitQuoted(p) {
    const s = String(p);
    if (!/["\\\x00-\x1f\x7f]/.test(s)) return s;
    return '"' + s.replace(/["\\\x00-\x1f\x7f]/g, function (ch) {
      const c = ch.charCodeAt(0);
      if (ch === '"' || ch === '\\') return '\\' + ch;
      return '\\' + (C_ESCAPES[c] || ('00' + c.toString(8)).slice(-3));
    }) + '"';
  }
  // a literal pathspec for a work-tree path; case-folded where the file system folds case, by Git's own fold: A-Z alone
  // (a lookup of a name with another letter that has a case: listUnder, namesReadApart)
  const literalSpec = (rel, extra) => ':(' + (extra ? extra + ',' : '') + 'literal' + (foldCase ? ',icase' : '') + ')' + rel;
  /* listUnder — the paths the shadow index (and, given `sha`, that tree too: `ls-files -z --with-tree=<sha>`) holds at or
     below any of `prefixes`: literal pathspecs on the command line (case-folded where the file system folds case), or,
     past a command-line length, the whole listing filtered here by the same rule. NEVER ONE CAPPED CALL (final review
     2): a listing past the runner's output limit (a captured node_modules below a folder a .gitignore now prunes) is
     asked again of the index's own tree (write-tree) and of `sha`, each by treeUnder, and the two joined. The single
     call refused the undo of a completed rewind (link_check_failed) whose target's .gitignore pruned the folder holding
     every file the undo row brings back, and skipped every capture while such a folder was tracked.
     NAMES OUTSIDE A-Z (undo review 7): Git's fold misses a tracked Uebung/x.txt (U-umlaut) below the junction uebung (u-umlaut), which
     the file system reads as one with it, so a prefix holding a letter outside ASCII is answered from Git's list of the paths
     holding one (oddNames: as long as those names, never the whole tree), filtered here by foldPath, and fails past the limit.
     -> string[] | null (Git failed, one folder's own entry list passed the limit: namesIn's NOT COVERED, or the list of paths
        holding a letter outside ASCII did) */
  async function listUnder(runIn, prefixes, sha) {
    const unfolded = foldCase ? prefixes.filter(function (p) { return holdsNonAscii(p); }) : [];
    const plain = unfolded.length ? prefixes.filter(function (p) { return !holdsNonAscii(p); }) : prefixes;
    const found = plain.length ? await listFolded(runIn, plain, sha) : [];
    if (!unfolded.length || !found) return found;
    const names = await oddNames(runIn, UNFOLDED_SPECS, sha);
    if (!names) return null;
    const wanted = new Set(unfolded.map(foldPath)), seen = new Set(found);
    for (const p of names) if (!seen.has(p) && atOrBelowAny(foldPath(p), wanted)) { seen.add(p); found.push(p); }
    return found;
  }
  // the paths the shadow index (given `sha`, that tree too) holds that these glob pathspecs match -> string[] | null (Git failed,
  // or their names alone passed the output limit)
  async function oddNames(runIn, specs, sha) {
    const r = await runIn(['ls-files', '-z'].concat(sha ? ['--with-tree=' + sha] : [], ['--'], specs));
    return r && r.code === 0 && !r.truncated ? nulNames(r) : null;
  }
  async function listFolded(runIn, prefixes, sha) {
    const args = ['ls-files', '-z'].concat(sha ? ['--with-tree=' + sha] : []);
    const specs = prefixes.map(function (p) { return literalSpec(p); });
    const whole = specs.join(' ').length >= 6000;
    const r = await runIn(whole ? args : args.concat(['--'], specs));
    if (r && r.code === 0 && !r.truncated) {
      const paths = nulNames(r);
      if (!whole) return paths;
      const wanted = prefixes.map(foldPath);
      return paths.filter(function (p) { return wanted.some(function (w) { return atOrBelow(p, w); }); });
    }
    if (!r || !r.truncated) return null;
    const index = await indexTree(runIn);
    if (!index) return null;
    const out = [], seen = new Set();
    for (const t of sha && sha !== index ? [index, sha] : [index]) {
      const found = await treeUnder(runIn, t, prefixes, false);
      if (!found) return null;
      for (const p of found) if (!seen.has(p)) { seen.add(p); out.push(p); }
    }
    return out;
  }
  // the shadow index as a tree (write-tree: tree objects in the checkpoint's own store only) -> sha | null
  async function indexTree(runIn) {
    const wt = await runIn(['write-tree']);
    const sha = String((wt && wt.stdout) || '').trim();
    return wt && wt.code === 0 && cp.isValidId(sha) ? sha : null;
  }
  /* gitlinksAtOrBelow — the gitlinks the shadow index records at or below any of these folders, as it spells them:
     ls-files -s, or past the runner's output limit (a captured folder of 100k files the target holds as a FILE) the
     index's own tree by treeUnder's records, never one capped call (final review 2: the single call refused the undo
     of a completed rewind that had turned that file into the folder). -> string[] | null */
  async function gitlinksAtOrBelow(runIn, dirs) {
    const r = await runIn(['ls-files', '-z', '-s', '--'].concat(dirs.map(function (d) { return literalSpec(d); })));
    let recs = null;
    if (r && r.code === 0 && !r.truncated) recs = String(r.stdout || '').split('\0');
    else if (r && r.truncated) {
      const index = await indexTree(runIn);
      recs = index ? await treeUnder(runIn, index, dirs, true) : null;
    }
    if (!recs) return null;
    return recs.filter(function (rec) { return rec.slice(0, 7) === '160000 '; }).map(function (rec) { return rec.slice(rec.indexOf('\t') + 1); });
  }
  // run `git <args> <pathspecs>`: on the command line while short, else from a NUL-separated file in the shadow git-dir
  async function gitWithPathspecs(runIn, gitDir, args, specs) {
    if (specs.join(' ').length < 6000 && !specs.some(function (s) { return /[\r\n]/.test(s); })) return runIn(args.concat(['--'], specs));
    const file = pathMod.join(gitDir, 'starnet-capture.pathspec');
    writePathspec(file, specs.join('\0') + '\0');
    try { return await runIn(args.concat(['--pathspec-from-file=' + file, '--pathspec-file-nul'])); }
    finally { try { fs.unlinkSync(file); } catch (e) { failNote('checkpoint.links.pathspec', e); } }
  }
  // a pathspec that leaves out everything BELOW a path but not the path itself (a gitlink, matched as a folder, survives
  // it). Glob specials are quoted in brackets: Git for Windows reads a backslash in a pathspec as a folder separator.
  const belowSpec = (rel) => ':(exclude,glob' + (foldCase ? ',icase' : '') + ')'
    + String(rel).replace(/[*?[\\]/g, function (ch) { return ch === '\\' ? '[\\\\]' : '[' + ch + ']'; }) + '/**';
  /* exactEntries — the records `git <args>` (ls-files -z, with -s or --with-tree=<sha>) lists AT each of `paths`, never
     below one: per path depth (a shallower path's belowSpec would hide a deeper one), each path's literal pathspec plus its
     belowSpec, chunked under a command-line length. Callers still match each record's path exactly. -> string[] | null */
  async function exactEntries(runIn, args, paths) {
    const byDepth = new Map();
    for (const p of paths) { const k = String(p).split('/').length; if (!byDepth.has(k)) byDepth.set(k, []); byDepth.get(k).push(String(p)); }
    const out = [];
    for (const k of Array.from(byDepth.keys()).sort(function (a, b) { return a - b; })) {
      const group = byDepth.get(k);
      for (let i = 0; i < group.length;) {
        const specs = [];
        for (let len = 0; i < group.length && (!specs.length || len < 6000); i++) { specs.push(literalSpec(group[i]), belowSpec(group[i])); len += 2 * group[i].length + 48; }
        const r = await runIn(args.concat(['--'], specs));
        if (!r || r.code !== 0 || r.truncated) return null;
        for (const rec of String(r.stdout || '').split('\0')) if (rec) out.push(rec);
      }
    }
    return out;
  }
  /* namesIn — the paths a `-z --name-only` listing (`git <args>`: diff-index, diff-tree) prints, every one of them at or
     below an entry of the tree `tree`, never depending on one capped call. The runner cuts a call off at its output limit
     (checkpoint-git.js maxBytes, 8 MB: about 120k paths, a captured node_modules) and answers truncated, so a whole
     listing that overflows is asked again per entry of the tree's root (literal pathspecs, a command line at a time),
     a batch that still overflows in halves, and one folder that still does per entry inside it (ls-tree <tree>:<folder>),
     down to one path. Review 6.2 (round 6's two listings refused the rewind after a big deletion, and reported a
     completed rewind as failed). Every other listing a capture or a rewind takes of a whole folder splits the same way
     (splitAsker): listUnder and gitlinksAtOrBelow by treeUnder (final review 2). NOT COVERED: a folder whose own entry
     list (that ls-tree, names only) passes the limit, a flat folder of roughly 150k-250k long names at 8 MB: the listing
     answers null, never a partial list, and a rewind that brings back or removes so many files of that one folder that
     their names alone pass the limit, or that must check them for links, is refused before anything is touched, with no
     undo row (restoreUncapturedConflicts, removedByReset, restoreLinkConflicts; a capture is skipped, health says why;
     deferred, the lane test header). So is any rewind to or from a tree holding such a folder on a Git older than 2.36, or
     past about a million records in that tree: linkRecords then lists every record from the root down.
     -> string[] | null (Git failed, or one folder's own entries passed the output limit) */
  async function namesIn(runIn, args, tree) {
    const whole = await runIn(args);
    if (whole && whole.code === 0 && !whole.truncated) return nulNames(whole);
    if (!whole || !whole.truncated) return null;
    const split = splitAsker(runIn, args, tree, nulNames);
    const top = await split.entries('');
    return top && top.length && (await split.askAll(top)) ? split.out : null;
  }
  /* namesBothWays — namesIn of `git <args> <a> <b>`, a listing that prints the same names with the two trees trading places (diff-tree
     --diff-filter=M), split, past the output limit, on `a` and then on `b`: a rewind asks it from the tree its capture staged, and its undo
     from the target's, so a folder whose own entry list fits in the one and not in the other refuses the rewind, never its undo (undo
     review 12: split on the staged tree alone, the rewind went ahead and its undo was refused on every try). One call while it fits.
       -> string[] | null */
  async function namesBothWays(runIn, args, a, b) {
    const whole = await runIn(args.concat([a, b]));
    if (whole && whole.code === 0 && !whole.truncated) return nulNames(whole);
    if (!whole || !whole.truncated) return null;
    let out = null;
    for (const [x, y] of [[a, b], [b, a]]) {
      const split = splitAsker(runIn, args.concat([x, y]), x, nulNames);
      const top = await split.entries('');
      if (!(top && top.length && (await split.askAll(top)))) return null;
      if (!out) out = split.out;
    }
    return out;
  }
  function nulNames(r) { return String((r && r.stdout) || '').split('\0').filter(Boolean); }
  /* splitAsker — namesIn's split, on its own: `git <args> -- <literal paths>` asked a command line at a time, a batch that
     overflows in halves, and one path that still does per entry inside it (ls-tree <tree>:<folder>, names only), each
     answer parsed by parse(r) into out. askAll(paths) -> false when Git failed or one folder's own entries overflowed */
  function splitAsker(runIn, args, tree, parse) {
    const out = [];
    const entries = async function (dir) {              // one folder's entries in `tree`, as full paths | null
      const r = await runIn(['ls-tree', '-z', '--name-only', dir ? tree + ':' + dir : tree]);
      return r && r.code === 0 && !r.truncated ? nulNames(r).map(function (n) { return dir ? dir + '/' + n : n; }) : null;
    };
    const ask = async function (chunk) {
      const r = await runIn(args.concat(['--'], chunk.map(function (p) { return ':(literal)' + p; })));
      if (r && r.code === 0 && !r.truncated) { for (const n of parse(r)) out.push(n); return true; }
      if (!r || !r.truncated) return false;
      if (chunk.length > 1) { const half = chunk.length >> 1; return (await ask(chunk.slice(0, half))) && ask(chunk.slice(half)); }
      const inside = await entries(chunk[0]);           // one folder whose own listing overflows: per entry inside it
      return !!(inside && inside.length) && askAll(inside);
    };
    const askAll = async function (paths) {
      for (let i = 0; i < paths.length;) {
        const chunk = [];
        for (let len = 0; i < paths.length && (!chunk.length || len < 6000); i++) { chunk.push(paths[i]); len += paths[i].length + 12; }
        if (!(await ask(chunk))) return false;
      }
      return true;
    };
    return { out: out, entries: entries, askAll: askAll };
  }
  /* treeUnder — every path (records: every `ls-tree -r` record) the tree `tree` holds at or below one of `prefixes`,
     folded where the file system folds case (as a literal icase pathspec matches), never depending on one capped call
     and never on the entry list of a folder ABOVE a prefix: each prefix as the tree spells it (spellings) asked by its
     literal path as namesIn asks a path (a command line at a time, a batch that overflows in halves, one folder that
     still does per entry inside it). So what a listing needs depends on each prefix's own subtree alone: a listing of
     more prefixes, or of a folder above one, needs every folder entry list a listing of fewer does. Undo review 1:
     it went down from the root, one folder's whole entry list at a time, so an undo whose pruned folder lay below a
     flat root (or a flat folder above it) of long names was refused (link_check_failed), a listing its rewind never
     took: the undo pruned a folder the reset had made, or listed a link's folder the rewind had not.
     -> string[] | null (Git failed, or one folder's own entry list at or below a prefix passed the output limit:
        namesIn's NOT COVERED) */
  async function treeUnder(runIn, tree, prefixes, records) {
    const parse = records ? function (r) { return String(r.stdout || '').split('\0').filter(function (rec) { return rec.indexOf('\t') > 0; }); } : nulNames;
    const split = splitAsker(runIn, ['ls-tree', '-r', '-z'].concat(records ? [] : ['--name-only'], [tree]), tree, parse);
    const spelled = await spellings(runIn, tree, prefixes);
    return spelled && (await split.askAll(spelled)) ? split.out : null;
  }
  const emptyTreeLike = (tree) => (String(tree).length === 64 ? '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321' : '4b825dc642cb6eb9a060e54bf8d69288fbee4904');
  /* spellings — these paths as `tree` spells them: each as given and, where the file system folds case, every other
     spelling of it the tree holds, found by Git's own matching (diff-tree from the empty tree, a literal icase pathspec
     per path and every spelling found so far excluded): each complete record names one more, so no folder's entry list
     is ever read, and the loop ends when Git prints nothing more. -> string[] | null (Git failed) */
  async function spellings(runIn, tree, paths) {
    const out = Array.from(new Set(paths.map(String)));
    if (!foldCase || !out.length) return out;
    const empty = emptyTreeLike(tree);
    const asked = out.slice(), spelled = new Set(out);
    for (let i = 0; i < asked.length;) {
      const chunk = [];
      for (let len = 0; i < asked.length && (!chunk.length || len < 4000); i++) { chunk.push(asked[i]); len += asked[i].length + 24; }
      const mine = out.filter(function (s) { return chunk.some(function (c) { return foldPath(s) === foldPath(c); }); });
      for (;;) {
        const r = await runIn(['diff-tree', '-r', '-z', '--ignore-submodules=none', '--no-renames', '--name-only', empty, tree, '--']
          .concat(chunk.map(function (c) { return ':(literal,icase)' + c; }), mine.map(function (s) { return ':(exclude,literal)' + s; })));
        if (!r || (r.code !== 0 && !r.truncated)) return null;
        const recs = String(r.stdout || '').split('\0');
        recs.pop();                                     // '' after the last NUL, or a record the output limit cut off
        let more = 0;
        for (const rec of recs) {
          for (const c of chunk) {
            if (!atOrBelow(rec, foldPath(c))) continue;
            const s = rec.split('/').slice(0, c.split('/').length).join('/');
            if (!spelled.has(s)) { spelled.add(s); out.push(s); mine.push(s); more++; }
          }
        }
        if (!r.truncated) break;
        if (!more) return null;                         // cut off before one complete record of a new spelling
      }
    }
    return out;
  }
  /* looksLikeRepo — is this `.git` (a folder, or a `gitdir:` file) a repository by a check STRICTER than Git's own
     is_git_directory: a real folder (never a link) holding a HEAD that names a ref or an object id, objects/ and refs/,
     and no commondir (a worktree's git-dir keeps those elsewhere). Where it says no, Git may still call it one: the walk
     then enters a folder Git skips, never the reverse, and restore's check takes it for one anyway (gitRepoAt). A
     `.git` FILE is read exactly as Git reads it (setup.c read_gitfile_gently): the literal prefix "gitdir: " (one
     space), then the WHOLE rest of the file, with only its trailing CR and LF bytes removed, as the path (never trimmed,
     never cut at a line break). Anything else is no gitfile to Git, which then reads the folder like any other, so the
     walk enters it too. A ref HEAD allows only Git's own spaces (space, tab, CR, LF) after "ref:". */
  async function looksLikeRepo(dotGit) {
    const quiet = async function (p) {
      try { return await lstatAsync(p); }
      catch (e) { if (!(e && (e.code === 'ENOENT' || e.code === 'ENOTDIR'))) failNote('checkpoint.links.nested', e); return null; }
    };
    const small = async function (p) {
      const st = await quiet(p);
      if (!st || !st.isFile() || st.size > 4096) return null;
      try { return await readText(p); } catch (e) { failNote('checkpoint.links.nested', e); return null; }
    };
    let gitDir = dotGit, st = await quiet(dotGit);
    if (st && st.isFile()) {
      const text = (await small(dotGit)) || '';
      if (text.slice(0, 8) !== 'gitdir: ') return false;
      const named = text.slice(8).replace(/[\r\n]+$/, '');
      if (!named) return false;
      gitDir = pathMod.resolve(pathMod.dirname(dotGit), named);
      st = await quiet(gitDir);
    }
    if (!st || st.isSymbolicLink() || !st.isDirectory()) return false;
    const head = await small(pathMod.join(gitDir, 'HEAD'));
    if (head == null || !(/^ref:[ \t\r\n]*refs\//.test(head) || /^[0-9a-f]{40}(?:[0-9a-f]{24})?(?:\s|$)/.test(head))) return false;
    if (await quiet(pathMod.join(gitDir, 'commondir'))) return false;
    const objects = await quiet(pathMod.join(gitDir, 'objects')), refs = await quiet(pathMod.join(gitDir, 'refs'));
    return !!(objects && objects.isDirectory() && refs && refs.isDirectory());
  }
  /* nestedRepos — which of these folders (each holds a `.git`) Git treats as an EMBEDDED REPOSITORY and never reads inside,
     by its own rule (dir.c treat_directory): one the shadow index records as a gitlink is never entered; one it tracks
     files below is walked like any folder, `.git` or not (a `git init` in a folder already captured); an untracked one
     whose `.git` is a repository is recorded as one gitlink (looksLikeRepo). The answer depends on the index alone, never
     on the runner's output limit (undo review 3: a listing cut off there answered "none", so an undo whose index, the
     target's, tracked a long flat folder below one such folder walked a clone beside it that its rewind had skipped,
     past the count its rewind took, and was refused). A call cut off settles each folder one of its complete records
     answered (a gitlink, or a path below it), and asks the other folders again, in halves down to one; a folder whose
     own call is cut off before a complete record cannot be answered. -> rel[] | null (Git failed, or a folder could not
     be answered: the walk is refused) */
  async function nestedRepos(runIn, workTree, rels) {
    const want = new Map(rels.map(function (r) { return [foldPath(r), r]; }));
    const indexed = new Map();                          // folded rel -> 'gitlink' | 'tree'
    const ask = async function (chunk) {
      const r = await runIn(['ls-files', '-z', '-s', '--'].concat(chunk.map(function (c) { return literalSpec(c); })));
      if (!r || (r.code !== 0 && !r.truncated)) return false;
      const recs = String(r.stdout || '').split('\0');
      recs.pop();                                       // '' after the last NUL, or a record the output limit cut off
      for (const rec of recs) {
        const tab = rec.indexOf('\t');
        if (tab < 0) continue;
        const p = foldPath(rec.slice(tab + 1));
        if (want.has(p)) { if (rec.slice(0, 7) === '160000 ' && !indexed.has(p)) indexed.set(p, 'gitlink'); continue; }
        for (const a of ancestorsOf(p)) if (want.has(a)) indexed.set(a, 'tree');
      }
      if (!r.truncated) return true;
      const rest = chunk.filter(function (c) { return !indexed.has(foldPath(c)); });
      if (!rest.length) return true;
      if (chunk.length === 1) return false;            // one folder, cut off before a complete record of it
      if (rest.length === 1) return ask(rest);
      const half = rest.length >> 1;                    // the rest in halves: a few calls, never one per folder
      return (await ask(rest.slice(0, half))) && ask(rest.slice(half));
    };
    for (let i = 0; i < rels.length;) {
      const chunk = [];
      for (let len = 0; i < rels.length && (!chunk.length || len < 6000); i++) { chunk.push(rels[i]); len += rels[i].length + 24; }
      if (!(await ask(chunk))) return null;
    }
    const out = [];
    for (const rel of rels) {
      const was = indexed.get(foldPath(rel));
      if (was === 'gitlink' || (!was && await looksLikeRepo(pathMod.join(workTree, rel, '.git')))) out.push(rel);
    }
    return out;
  }
  /* targetIgnoreRules — the TARGET's own .gitignore texts where they differ from the work tree's (diff-index, one glob
     pathspec; a .gitignore the target lacks is skipped), by folder (folded), for a rewind's walk (scanTree's
     targetRules, final review 2). A rewind leaves in place what no capture took; when the person's .gitignore pruned a
     folder the target's does not (a node_modules listed only since), the rewind's undo, a rewind to a point whose
     .gitignore does, walked that folder from the work tree's rules alone: past the walk's budget the undo was refused,
     and within it the undo's capture took the whole folder and its reset deleted it. With them its walk prunes the
     folder and its capture leaves it out, so it stays where it is. EVERY ONE OF THEM is read (ignoreTexts), never a
     count past which they are dropped (undo closure: past 32 changed .gitignore files the walk pruned by the work tree's
     rules alone, so a rewind across 33 of them completed and its undo, walking the node_modules the undo row's
     .gitignore listed, was refused).
     Where the file system folds case a `.GITIGNORE` is one too, as Git reads it there (IGNORE_FILES; undo review 2: the
     undo row's node_modules rule in a root `.GITIGNORE` was never read, and the undo took and deleted 40 files). In a
     folder that reads case apart Git does not read it, and a rewind is refused there (scanTree's CASE APART, undo review 9).
       -> Map(folded folder -> text) | null (none differs) | false (Git could not list or read them: the rewind is
          refused, as its walk could not be shown to prune what the target's .gitignore files prune) */
  const IGNORE_FILES = ':(glob' + (foldCase ? ',icase' : '') + ')**/.gitignore';
  async function targetIgnoreRules(runIn, sha) {
    const r = await runIn(['diff-index', '-z', '--no-renames', '--name-only', sha, '--', IGNORE_FILES]);
    if (!r || r.code !== 0 || r.truncated) return false;
    return ignoreTexts(runIn, sha, nulNames(r));
  }
  /* ignoreTexts — the text of each of these .gitignore paths in `treeish` (one it lacks, or holds as a link, has none),
     by folder (folded; two spellings of one folder joined, so either's names prune and either's negations count), for
     targetIgnoreRules and for the undo's own read before a rewind's commit. Every line of every one, a command line of
     pathspecs at a time in one `git grep -a` ("<treeish>:<path>\0<line>\n" per line, every config that would change
     that shape set back), whatever Git's binary detection or attributes say: with -I (undo review 1) a NUL byte in a
     .gitignore, or a .gitattributes marking it binary or -diff, made grep skip it, so its rules read as absent while Git
     and the walk still applied them, and an undo walked and emptied the node_modules its row's .gitignore lists. A
     batch whose output passes the runner's limit is asked again in halves, and one file still past it by its bytes
     alone (cat-file blob: no per-line prefix), so only a single .gitignore past the limit (8 MB) answers false.
       -> Map(folded folder -> text) | null (none of them is held) | false (Git could not list or read them) */
  async function ignoreTexts(runIn, treeish, paths) {
    const texts = await ignoreFiles(runIn, treeish, paths);
    if (!texts) return texts === false ? false : null;
    const rules = new Map();
    for (const [p, text] of texts) {
      const k = foldPath(p.lastIndexOf('/') >= 0 ? p.slice(0, p.lastIndexOf('/')) : '');
      rules.set(k, rules.has(k) ? rules.get(k) + '\n' + (text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text) : text);
    }
    return rules.size ? rules : null;
  }
  // ignoreTexts' read, by path as `treeish` spells it -> Map(path -> text) | null (no path asked) | false
  async function ignoreFiles(runIn, treeish, paths) {
    if (!paths.length) return null;
    const texts = new Map(), prefix = treeish + ':';
    const read = async function (chunk) {
      const g = await runIn(['-c', 'grep.lineNumber=false', '-c', 'grep.column=false', '-c', 'grep.fullName=true', '-c', 'color.grep=never',
        'grep', '-z', '-a', '-F', '--no-color', '--full-name', '-e', '', treeish, '--'].concat(chunk.map(function (p) { return ':(literal)' + p; })));
      if (g && g.code === 1 && !g.truncated) {           // no line at all, only where each file asked is empty or not there: a Git killed from outside answers 1 too
        if (String(g.stdout || '')) return false;
        const sizes = await runIn(['ls-tree', '-z', '-l', treeish, '--'].concat(chunk.map(function (p) { return ':(literal)' + p; })));
        if (!sizes || sizes.code !== 0 || sizes.truncated) return false;
        return nulNames(sizes).every(function (rec) { return rec.slice(0, rec.indexOf('\t')).trim().split(/\s+/)[3] === '0'; });
      }
      if (g && g.code === 0 && !g.truncated) {
        const out = String(g.stdout || '');
        for (let at = 0; at < out.length;) {
          const nul = out.indexOf('\0', at), nl = nul < 0 ? -1 : out.indexOf('\n', nul + 1);
          if (nul < 0 || nl < 0 || out.slice(at, at + prefix.length) !== prefix) return false;
          const p = out.slice(at + prefix.length, nul);
          texts.set(p, (texts.has(p) ? texts.get(p) : '') + out.slice(nul + 1, nl) + '\n');
          at = nl + 1;
        }
        return true;
      }
      if (!g || !g.truncated) return false;
      if (chunk.length > 1) { const half = chunk.length >> 1; return (await read(chunk.slice(0, half))) && read(chunk.slice(half)); }
      const one = await runIn(['cat-file', 'blob', treeish + ':' + chunk[0]]);   // a regular file: grep printed its lines
      if (!one || one.code !== 0 || one.truncated) return false;
      texts.set(chunk[0], String(one.stdout || ''));
      return true;
    };
    for (let i = 0; i < paths.length;) {
      const chunk = [];
      for (let len = 0; i < paths.length && (!chunk.length || len < 6000); i++) { chunk.push(paths[i]); len += paths[i].length + 12; }
      if (!(await read(chunk))) return false;
    }
    return texts;
  }
  /* unfollowedRules — why a rewind that changes these .gitignore files (paths: where the undo row, `mine`, and the target,
     `theirs`, differ; their texts by path) cannot keep what they ignore in place both ways, or '' when it can. THE RULES A
     REWIND CHANGES (undo review 2): its capture goes by the rules of the work tree, and its undo's by the target's, so a
     file or folder only one side ignores is kept out of the other's capture by an info/exclude line (scanTree's keptOut,
     keptFile), which only a plain name gives. So a rule the rewind adds or removes must be one plain name (node_modules,
     dist/, /build, the same led by a double star), and no .gitignore of either side, nor any the walk read, may hold
     a negation (it can re-include what such a line keeps out, or the reverse) or a NUL byte (Git reads a line up to
     it). Rules the rewind does not change ignore the same paths on both sides, a glob too, so neither capture takes
     what the other leaves */
  function unfollowedRules(paths, mine, theirs, notes) {
    const read = function (texts, p) {
      const t = String((texts && texts.get(p)) || '');
      return t.charCodeAt(0) === 0xFEFF ? t.slice(1) : t;
    };
    for (const n of notes) if (n.negation || n.nul) return '"' + n.path + '" holds ' + (n.nul ? 'a NUL byte' : 'a negation (a line starting with !)');
    for (const p of paths) {
      const a = read(mine, p), b = read(theirs, p);
      if (a.indexOf('\0') >= 0 || b.indexOf('\0') >= 0) return '"' + p + '" holds a NUL byte';
      const la = ruleLines(a), lb = ruleLines(b), sa = new Set(la), sb = new Set(lb);
      const neg = la.concat(lb).find(function (l) { return l[0] === '!'; });
      if (neg) return '"' + p + '" holds the negation "' + neg.slice(0, 80) + '"';
      const changed = la.filter(function (l) { return !sb.has(l); }).concat(lb.filter(function (l) { return !sa.has(l); }));
      const odd = changed.find(function (l) { return !plainRule(l); });
      if (odd) return 'rewinding changes the rule "' + odd.slice(0, 80) + '" in "' + p + '", which is not one plain name';
    }
    return '';
  }
  // the gitlinks the shadow index records at a folder ABOVE any of these links (folded paths) | null
  async function gitlinksAbove(runIn, list) {
    const above = new Map();
    for (const l of list) for (const a of ancestorsOf(l.path)) above.set(foldPath(a), a);
    if (!above.size) return [];
    const recs = await exactEntries(runIn, ['ls-files', '-z', '-s'], Array.from(above.values()));
    if (!recs) return null;
    const out = [];
    for (const rec of recs) {
      const tab = rec.indexOf('\t');
      if (tab > 0 && rec.slice(0, 7) === '160000 ' && above.has(foldPath(rec.slice(tab + 1)))) out.push(foldPath(rec.slice(tab + 1)));
    }
    return out;
  }
  // A COMPLETE ANSWER, NOT AN EXIT CODE (undo review 8). check-ignore's 1 is its own "none ignored", and a launch that failed
  // answers -1 (checkpoint-git.js, undo review 7). But a Git killed from outside (taskkill /F, process.kill) ends with exit code 1 and no
  // output, and no runner can tell that from its own: the person's ignored file read as ignored by nothing and was written over or deleted,
  // ok:true on both calls. So each name is asked with -v -n, which prints one line per name whatever it answers (below: ruleNegated), and fewer whole lines
  // than names is no answer (the runner's output limit: in halves, as ignoreFiles asks). grep's 1 and rev-parse's 1 are read the same way (ignoreFiles, pinAttributes).
  // check-ignore takes -z only with --stdin (the runner gives Git no stdin) and no --literal-pathspecs; it matches each
  // name literally and prints it back, C-quoted when it holds a quote, a backslash or a control character.
  // noIndex (--no-index): whether the RULES exclude the path, its type read off disk. Plain check-ignore names no path its
  // index tracks a path at or below: a folder holding a tracked file, which Git adds nothing new from either way, and a
  // FILE where the index still tracks paths below its name (a folder at the last capture), which `add -A` does leave
  // out when a rule names it (undo review 6: restoreUncapturedConflicts asks every untracked file by the rules alone)
  async function checkIgnored(runIn, names, noIndex) {
    const ignored = new Set();
    // null | { ok:false, code }
    const ask = async function (chunk) {
      const ci = await runIn(['-c', 'core.quotePath=false', 'check-ignore', '-v', '-n'].concat(noIndex ? ['--no-index'] : [], ['--'], chunk));
      if (ci && ci.truncated && chunk.length > 1) { const half = chunk.length >> 1; return (await ask(chunk.slice(0, half))) || ask(chunk.slice(half)); }
      if (!ci || (ci.code !== 0 && ci.code !== 1)) return { ok: false, code: (ci && ci.code) != null ? ci.code : 'error' };
      // what follows the last newline is '', or a line a kill cut off: it counts for nothing
      const lines = String(ci.stdout || '').split('\n').slice(0, -1).map(function (l) { return l.replace(/\r$/, ''); });
      if (lines.length !== chunk.length) return { ok: false, code: 'an answer for ' + lines.length + ' of ' + chunk.length + ' names' };
      for (const line of lines) {
        const tab = line.lastIndexOf('\t'), negated = tab > 0 ? ruleNegated(line.slice(0, tab)) : null;
        if (negated == null) return { ok: false, code: 'an answer it could not read' };
        if (!negated) ignored.add(line.slice(tab + 1));
      }
      return null;
    };
    for (let i = 0; i < names.length;) {
      const chunk = [];
      for (let len = 0; i < names.length && (!chunk.length || len + names[i].length < 6000); i++) { chunk.push(names[i]); len += names[i].length + 1; }
      const failed = await ask(chunk);
      if (failed) return failed;
    }
    return { ok: true, ignored: ignored };
  }
  // the part before the tab of a line of check-ignore -v -n: "::" (no rule), or "<source>:<line>:<pattern>", the source C-quoted when
  // it holds a quote, a backslash or a control character. -> whether no rule ignores the name: true | false | null (an unquoted source
  // holding that shape itself could hide which)
  function ruleNegated(rule) {
    if (rule === '::') return true;
    const quoted = /^"(?:[^"\\]|\\.)*":\d+:(!?)/.exec(rule);
    if (quoted) return !!quoted[1];
    const marks = rule.match(/:\d+:!?/g) || [];
    const negs = marks.filter(function (m) { return m[m.length - 1] === '!'; }).length;
    return !marks.length || (negs && negs < marks.length) ? null : negs > 0;
  }
  // a path as check-ignore is asked it (a leading `:` would read as pathspec magic: `./:…`)
  const ignoreAsked = (p) => (p[0] === ':' ? './' + p : p);
  return {
    IGNORE_FILES: IGNORE_FILES, gitQuoted: gitQuoted, literalSpec: literalSpec, listUnder: listUnder,
    oddNames: oddNames, gitlinksAtOrBelow: gitlinksAtOrBelow, gitWithPathspecs: gitWithPathspecs,
    exactEntries: exactEntries, namesIn: namesIn, namesBothWays: namesBothWays, nulNames: nulNames,
    treeUnder: treeUnder, emptyTreeLike: emptyTreeLike, looksLikeRepo: looksLikeRepo, nestedRepos: nestedRepos,
    targetIgnoreRules: targetIgnoreRules, ignoreTexts: ignoreTexts, ignoreFiles: ignoreFiles,
    unfollowedRules: unfollowedRules, gitlinksAbove: gitlinksAbove, checkIgnored: checkIgnored,
    ignoreAsked: ignoreAsked
  };
}

module.exports = { createGitInspector: createGitInspector };
