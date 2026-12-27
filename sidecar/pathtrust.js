/* sidecar/pathtrust.js — CONVERSATIONAL PATH TRUST (NS-5 Project Lens core).

   The fs.* tools are jailed to <workspaces>/<agentId>/ (fs.js resolveInside). This module is the ONE
   sanctioned way an fs tool call may reach a path OUTSIDE that jail: it resolves the referenced absolute
   path against a per-station set of BLESSED PROJECT ROOTS and, when the path is not yet under any blessed
   root, mediates a SINGLE consent decision ("work in <root>? always / once / no"). "always" records a
   standing PATH grant (dangerKey `path:<normalized-real-root>`) that the sidecar persists fail-closed and
   the existing /api/permissions surface lists + revokes. Reads flow once a root is blessed; writes stay
   consent-gated by the normal broker scope rules (this module only clears the path boundary, never the
   write-scope boundary).

   HARDLINES that no bless can cross (generalized from fs.js's jail + index.js hardlineFloor):
     • .env / .git internals anywhere in the path            (secret + repo-plumbing floor)
     • NUL bytes, UNC / network paths (\\server\share, //h)  (illegal / off-host)
     • symlink escape: the REAL (realpath-resolved) target must stay inside the blessed root's REAL path,
       re-proven on every access — a symlink planted under a blessed root cannot walk back out.

   THE UNATTENDED RULE (enforced here, not optional): only an INTERACTIVE run with a live prompt() may
   bless a NEW root. An autonomous run (surface !== 'interactive', or no prompt wired) that references an
   un-blessed outside path is a HARD DENY with NO prompt — silence is never consent, and a headless/cron
   run can never widen its own reach.

   makePathTrust({ fsp, pathMod, roots, bless, touch, isGitRepoOf, workspaceRoot, now, maxWalk }) -> { guard, detectRoot, normalizeRoot }
     fsp        : node:fs/promises (injected) — realpath / stat only, never writes.
     pathMod    : node:path (injected).
     roots      : () => [normalizedRealRoot...]  — the LIVE blessed set (index.js derives it from the
                  `path:*` grants, so a revoke takes effect on the very next call with no restart).
     bless      : async (rootReal, { isGitRepo, now }) => bool  — persist the standing grant + upsert the
                  known-projects store (persist-before-commit in index.js); false ⇒ deny (never committed).
     touch      : (rootReal, absPath, meta) => void  — bump lastTouchedAt on I/O under a known root (best-effort).
                  meta.user === true iff a USER-caused run did the I/O (guard o.userTouch, default: surface ===
                  'interactive'). The host bumps recency ONLY for user touches: the agent's own away work must
                  never keep its folder "most recently worked in" (the self-reinforcing night-focus loop, 2026-10-05).
     isGitRepoOf: async (rootReal) => bool  — light metadata for the store (has a .git entry).
     workspaceRoot: absolute parent of the private per-agent workspaces; standing grants and Full Access do
                  not override ownership beneath this root.
     now        : injected clock.
     maxWalk    : ancestor-walk cap for git-root detection (default 40).
     guardedFolders: () => [{ dir, reason }] — folders whose files run with nobody watching (a granted routine script's
                  folder: final review #7). A tainted write inside one asks a watched run and is refused unattended.

   guard(absPath, { scope, surface, prompt, agentId }) -> { base, abs }   // throws on any deny
     scope   : 'read' | 'write' (write only reaches here AFTER the broker's own scope consent).
     surface : 'interactive' | 'autonomous'.
     prompt  : async (proposedRoot, { path, scope }) => 'always'|'once'|'full'|'deny'|...  (null ⇒ autonomous).

   Pure decision core over injected node deps (matches fs.js / permgrants.js). No env, no wall-clock. */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { (root.SK = root.SK || {}).pathtrust = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* THE CREDENTIAL FLOOR (2026-10-10 security pass). The THIS COMPUTER profile gives every run — scheduled and
     chat-driven ones included, except one a group or a non-owner channel sender started (the host withholds the
     profile's reach there, 2026-11-25) — read access to any non-hardline path with no card, and fs.read never asks. So a
     prompt-injected routine could read the user's SSH keys, cloud CLI logins, other AI CLIs' tokens, release
     signing keys or browser profiles and fetch them out. These well-known credential stores are part of the
     floor: no project grant or Full Access reaches them; only host-wide Full Power (unrestrictedHost, which
     bypasses this whole function) does — the operator's explicit "this agent is me" switch. Matched on path
     SEGMENTS (forward-slashed, case-folded), so a name merely containing ".ssh" is not caught. */
  const CREDENTIAL_STORES = [
    [/(^|\/)\.(ssh|gnupg|aws|azure|kube|tauri|starnet-signing|starnet-keys|fly|codex)(\/|$)/, 'SSH, GPG, cloud CLI and signing keys'],
    [/(^|\/)(\.netrc|_netrc|\.git-credentials|\.pypirc|\.pgpass|\.npmrc)$|(^|\/)\.cargo\/credentials(\.toml)?$/, 'saved login credentials'],
    // gcloud and the GitHub CLI keep their logins under %APPDATA% on Windows, ~/.config elsewhere
    [/(^|\/)\.docker\/config\.json$|(^|\/)\.config\/(gcloud|gh)(\/|$)|(^|\/)appdata\/roaming\/(gcloud|github cli)(\/|$)|(^|\/)\.claude\/\.credentials\.json$/, 'cloud and developer CLI logins'],
    [/(^|\/)microsoft\/(credentials|protect|vault)(\/|$)|(^|\/)library\/keychains(\/|$)|(^|\/)\.local\/share\/keyrings(\/|$)/, 'the operating system credential store'],
    // browser profiles are matched under their real parent folders (AppData, ~/.config and its snap/flatpak
    // twins, ~/Library) — a project folder merely NAMED chromium or vivaldi is an ordinary project. The [^\/]*
    // suffix keeps the Beta/Dev/SxS/Stable siblings ("Chrome SxS", "Edge Beta", "google-chrome-beta").
    // A Microsoft Store (MSIX) browser keeps its AppData under Packages/<pkg>/LocalCache/{Local,Roaming}.
    // Opera's ~/.config folders are named exactly, so ~/.config/operator or .config/operations stay readable.
    [/(^|\/)(appdata|localcache)\/(local|roaming)\/(google\/chrome|chromium|microsoft\/edge|bravesoftware\/brave-browser|vivaldi|opera software|mozilla\/firefox)[^\/]*(\/|$)|(^|\/)\.mozilla\/firefox(\/|$)|(^|\/)(\.config|\.var\/app\/[^\/]+\/config|snap\/chromium\/common)\/(google-chrome[^\/]*|chromium|vivaldi[^\/]*|brave-?software|opera(-beta|-developer|-gx)?|microsoft-edge[^\/]*)(\/|$)|(^|\/)library\/(cookies|application support\/(google\/chrome[^\/]*|chromium|vivaldi|firefox|microsoft edge[^\/]*|bravesoftware|com\.operasoftware\.opera[^\/]*))(\/|$)/, 'browser profiles (cookies and saved passwords)']
  ];
  function credentialFloor(p) {
    const s = String(p || '').replace(/\\/g, '/').toLowerCase();
    for (const [rx, what] of CREDENTIAL_STORES) if (rx.test(s)) return what;
    return null;
  }

  /* the unconditional floor: a reason if the path is illegal or protected regardless of any grant, else null. Pure (no
     deps), and exported: a file LEAVING the station (sidecar/egress-files.js) checks this same floor on every spelling
     of its name, whatever the run's access posture. */
  function hardlineReason(rawAbs, resolvedAbs) {
    if (rawAbs.indexOf('\0') >= 0) return 'illegal path (NUL): ' + rawAbs;
    // UNC / network path — off-host, never blessable. Check the RAW string (P.resolve can mangle it).
    if (/^[\\/]{2}/.test(rawAbs)) return 'network paths (UNC) are not permitted: ' + rawAbs;
    const probe = resolvedAbs || rawAbs;
    // `:` too: NTFS stream syntax (`.env::$DATA`, `.git::$INDEX_ALLOCATION\hooks`) opens the protected file itself, and the
    // guard's realpath re-proof only canonicalizes a target that already exists
    if (/(^|[\\/])\.env(\.|:|$)/i.test(probe)) return 'reading ' + probe + ' is blocked by the protected-file floor (.env)';
    if (/(^|[\\/])\.git([\\/:]|$)/i.test(probe)) return 'reading ' + probe + ' is blocked by the protected-file floor (.git)';
    const cred = credentialFloor(probe);
    if (cred) return 'reading ' + probe + ' is blocked by the credential floor (' + cred + ') — no setting reaches it, Full Access included';
    return null;
  }

  /* FILES THAT BECOME ORDERS OR RUN BY THEMSELVES (fix-sec2 review2 #8). A run that read outside content may still
     write its own workspace and the trusted projects with no card. Some files there are not data, though: an agent
     follows a project's instruction files as standing orders (projectbless.js INSTRUCTION_FILES: AGENTS.md, CLAUDE.md,
     .cursorrules), and a loop's derived check (index.js detectCheckCommand), git hooks and editor tasks run others with
     nobody watching. A tainted write to one of them asks a watched run (this one access) and is refused to an unattended
     run. Matched on the final name, case-folded, with Windows' trailing dots and spaces and an NTFS stream suffix cut, so
     `AGENTS.md.` or `CLAUDE.md::$DATA` is the same file. A test locks the instruction names to projectbless's list. */
  const STANDING_INSTRUCTIONS = ['agents.md', 'claude.md', '.cursorrules'];
  const STANDING_AUTORUN = ['package.json', 'conftest.py', 'pytest.ini', 'tox.ini', 'pyproject.toml', 'setup.cfg', 'setup.py',
    'cargo.toml', 'build.rs', 'go.mod', 'makefile', 'gnumakefile', 'gemfile', '.rspec', '.envrc'];
  function standingFileReason(abs) {
    const parts = String(abs == null ? '' : abs).split(/[\\/]+/).filter(Boolean)
      .map(s => s.replace(/:.*$/, '').replace(/[. ]+$/, '').toLowerCase());
    const name = parts[parts.length - 1] || '';
    const dir = parts[parts.length - 2] || '';
    if (STANDING_INSTRUCTIONS.indexOf(name) >= 0) return name + ' (project instructions an agent follows as standing orders)';
    if (STANDING_AUTORUN.indexOf(name) >= 0) return name + ' (a project check or a build runs what it says)';
    if (parts.slice(0, -1).indexOf('.husky') >= 0) return '.husky/' + name + ' (a git hook)';
    if (dir === '.vscode' && name === 'tasks.json') return '.vscode/tasks.json (editor tasks that can run when the folder opens)';
    return '';
  }

  function makePathTrust(deps) {
    deps = deps || {};
    const fsp = deps.fsp, P = deps.pathMod;
    if (!fsp || !P) throw new Error('pathtrust requires { fsp, pathMod }');
    const rootsFn = typeof deps.roots === 'function' ? deps.roots : (() => []);
    const bless = typeof deps.bless === 'function' ? deps.bless : null;
    const touch = typeof deps.touch === 'function' ? deps.touch : (() => {});
    const isGitRepoOf = typeof deps.isGitRepoOf === 'function' ? deps.isGitRepoOf : (async () => false);
    const guardedFolders = typeof deps.guardedFolders === 'function' ? deps.guardedFolders : (() => []);
    const workspaceRoot = deps.workspaceRoot ? P.resolve(String(deps.workspaceRoot)) : '';
    const now = typeof deps.now === 'function' ? deps.now : (() => null);
    const MAX_WALK = Number(deps.maxWalk) > 0 ? Number(deps.maxWalk) : 40;
    const isReservedWorkspaceId = typeof deps.isReservedWorkspaceId === 'function' ? deps.isReservedWorkspaceId
      : (typeof require === 'function' ? require('./workspace-reserved.js').isReservedWorkspaceId : (() => false));

    const winish = P.sep === '\\';
    function pathInside(abs, base) {
      let a = P.resolve(abs), b = P.resolve(base);
      if (winish) { a = a.toLowerCase(); b = b.toLowerCase(); }
      return a === b || a.indexOf(b + P.sep) === 0;
    }
    /* A GRANTED SCRIPT'S FOLDER (final review #7, 2026-11-08). A routine's script runs with its grants and nobody watching,
       and the station checks the script's own bytes before each run (index.js cronScriptDigest); what it loads beside it
       (helper.js, a json.py that shadows Python's, a package in its node_modules) was not checked, and a run that read
       outside content could rewrite those in its own workspace with no card. So a tainted write of a file that can be
       loaded as code inside such a folder (any depth; anything at all under a node_modules or __pycache__ there) is a
       standing file: a watched run asks for this one access, an unattended one is refused. Data (a report, notes, a CSV)
       still flows, so a routine whose script sits at its workspace's root keeps writing its results. A failing list
       guards nothing more, and never throws here (the write keeps every other check). */
    const LOADABLE = /\.(?:js|cjs|mjs|ts|cts|mts|jsx|tsx|node|py|pyw|pyc|pyo|pyd|pth|sh|bash|zsh|ps1|psm1|psd1|bat|cmd|vbs|wsf|dll|so|dylib|exe)$/i;
    function guardedFolderReason(abs) {
      let list = [];
      try { list = guardedFolders() || []; } catch (_) { list = []; }
      for (const g of (Array.isArray(list) ? list : [])) {
        const dir = g && typeof g.dir === 'string' ? g.dir : '';
        if (!dir || !pathInside(abs, dir)) continue;
        const rel = P.relative(P.resolve(dir), P.resolve(abs));
        const parts = rel.split(/[\\/]+/).filter(Boolean).map(s => s.replace(/:.*$/, '').replace(/[. ]+$/, '').toLowerCase());
        const name = parts[parts.length - 1] || '';
        if (g.whole === true || LOADABLE.test(name) || parts.slice(0, -1).some(s => s === 'node_modules' || s === '__pycache__'))
          return String((g && g.reason) || 'a file beside a script that runs unattended').slice(0, 200);
      }
      return '';
    }
    async function realpathOrSelf(p) {
      try { return await fsp.realpath(p); }
      catch (e) { throw new Error('cannot resolve filesystem path (possibly a dangling symlink): ' + p + ': ' + ((e && e.message) || e)); }
    }
    // realpath the DEEPEST existing ancestor of a (possibly not-yet-created) absolute path, so a symlink
    // anywhere along the real chain is resolved before the containment test (symlink-escape re-proof).
    async function realpathDeepest(abs) {
      let cur = P.resolve(abs);
      for (;;) {
        try { await fsp.lstat(cur); }
        catch (e) {
          if (!e || e.code !== 'ENOENT') throw e;
          const parent = P.dirname(cur);
          if (!parent || parent === cur) throw new Error('cannot resolve filesystem path: ' + abs);
          cur = parent;
          continue;
        }
        return realpathOrSelf(cur);
      }
    }

    // stable key for a root: realpath (canonical) — index.js stores this same string as `path:<root>`, so
    // the grant key, the projects-store key, and this comparison are ONE string. Case is left as realpath
    // returns it; pathInside is case-insensitive on win32, so any residual case difference still matches.
    function normalizeRoot(abs) { return P.resolve(String(abs == null ? '' : abs)); }

    // propose the project root to bless for a referenced path: the nearest ancestor that is a git repo
    // (natural project boundary), else the directory containing the file. Bounded ancestor walk.
    async function detectRoot(absPath) {
      const abs = P.resolve(absPath);
      let dir = P.dirname(abs);
      try { const st = await fsp.stat(abs); if (st.isDirectory()) dir = abs; } catch (_) {}
      let cur = dir;
      for (let i = 0; i < MAX_WALK; i++) {
        try { await fsp.stat(P.join(cur, '.git')); return cur; } catch (_) {}
        const parent = P.dirname(cur);
        if (!parent || parent === cur) break;
        cur = parent;
      }
      return dir;
    }

    async function guard(absPath, o) {
      o = o || {};
      const scope = o.scope === 'write' ? 'write' : 'read';
      const surface = o.surface === 'interactive' ? 'interactive' : 'autonomous';
      const prompt = typeof o.prompt === 'function' ? o.prompt : null;
      const fullAccess = o.fullAccess === true;
      const unrestrictedHost = o.unrestrictedHost === true;
      /* A RUN THAT READ OUTSIDE CONTENT DOES NOT WRITE THE HOST UNASKED (fix-sec2, review 5). This Computer and Full
         Power let a run reach every host path with no card. After the run read a web page, a connector or another
         untrusted source (o.tainted, the host's latch), that would let the page's author write a Startup entry, a
         LaunchAgent, ~/.bashrc or StarNet's own data (a routine's terminal grant) with no prompt. So a tainted WRITE
         gets no host-wide pass: its own workspace and the trusted projects still flow; anything else asks a watched run
         for this one access (never a standing grant), and is refused to an unattended one. Reads are unchanged. */
      // o.tainted() may name the source (review2 #12: the card says what the run read); any truthy answer is taint
      let taintedWrite = false, taintSource = '';
      if (scope === 'write' && o.tainted != null) {
        try {
          const t = typeof o.tainted === 'function' ? o.tainted() : (o.tainted === true);
          taintedWrite = !!t;
          taintSource = typeof t === 'string' ? t.slice(0, 300) : '';
        } catch (_) { taintedWrite = true; }
      }
      // WHO caused this I/O, for recency metadata only (never an authority input): an explicit host-minted flag wins,
      // otherwise a watched interactive run is the user's and everything else is the agent's.
      const userTouch = (o.userTouch === true || o.userTouch === false) ? o.userTouch : surface === 'interactive';

      const raw = String(absPath == null ? '' : absPath);
      const norm = P.resolve(raw);
      // NUL and UNC are not local filesystem targets StarNet can pass to Node safely. Full Power removes
      // policy restrictions, not path syntax validity or the distinction between this computer and a share.
      if (raw.indexOf('\0') >= 0) throw new Error('illegal path (NUL): ' + raw);
      if (/^[\\/]{2}/.test(raw)) throw new Error('network paths (UNC) are not local computer paths: ' + raw);
      // Host-wide Full Power intentionally bypasses project blessings, cross-agent workspace ownership, symlink
      // containment and the protected-file floor (.env, .git): DECISIONS.md "FULL POWER MEANS THE WHOLE LOCAL COMPUTER"
      // names those two, and 0.15.2/0.15.3 (GHSA-2hpj #2) refused them, so a Full Power agent could not write a
      // project's own .env (owner decision 2026-11-19 restores them). The CREDENTIAL floor stays, on the path as named
      // and on the real target a link resolves to: SSH and signing keys, cloud logins, browser profiles. The OS remains
      // the authority on the rest.
      // o.protectedFloor (0.15.4 audit B2): the host sets it on a run that outside content STARTED. That run keeps the
      // whole floor (.env, .git and credentials) on a host-wide read or write, as 0.15.3 did for every Full Power run.
      if (unrestrictedHost && !taintedWrite) {
        const keepFloor = o.protectedFloor === true;
        const credOf = (p) => { const c = credentialFloor(p); return c ? 'reading ' + p + ' is blocked by the credential floor (' + c + ') — no setting reaches it, Full Access included' : null; };
        const fhr = keepFloor ? hardlineReason(raw, norm) : credOf(norm);
        if (fhr) throw new Error(fhr);
        const freal = await realpathDeepest(norm);
        const frhr = keepFloor ? hardlineReason(freal, freal) : credOf(freal);
        if (frhr) throw new Error(frhr + ' (reached via ' + norm + ')');
        return { base: (P.parse(norm).root || P.dirname(norm)), abs: norm, unrestrictedHost: true };
      }
      const hr = hardlineReason(raw, norm);
      if (hr) throw new Error(hr);

      // REAL target (symlinks along the existing chain resolved) — the value every containment test uses.
      const real = await realpathDeepest(norm);
      /* AND THE FLOOR IS RE-PROVEN ON IT. The hardline above only ever saw the RAW and RESOLVED strings, so a
         symlink named innocently (notes.txt -> /proj/.env) sailed through: the name carries no `.env`, the
         real target does. Containment was already re-proven against `real`; the protected-file floor was not,
         which made a one-line symlink inside an ALREADY-blessed root a complete bypass of the .env/.git floor.
         Same function, same rules, now applied to what will actually be opened. */
      const rhr = hardlineReason(real, real);
      if (rhr) throw new Error(rhr + ' (reached via ' + norm + ')');

      // review2 #8: a tainted write to a file that becomes orders or runs by itself asks first, even in its own
      // workspace or a trusted project (above standingFileReason). A yes allows this one access and records nothing.
      const standing = taintedWrite ? (standingFileReason(norm) || standingFileReason(real) || guardedFolderReason(norm) || guardedFolderReason(real)) : '';
      let standingYes = false;
      if (standing) {
        if (surface !== 'interactive' || !prompt)
          throw new Error('this run read outside content, so it cannot write ' + standing + ' without asking: ' + norm);
        const said = await prompt(P.dirname(norm), { path: norm, scope: 'write', standing: standing, tainted: true, taintedBy: taintSource });
        if (!/^(?:once|session|always|full)$/.test(String(said || ''))) throw new Error('access to ' + norm + ' was denied');
        standingYes = true;
      }

      // Agent workspaces are private jails, not station-global projects. A stale or accidentally-created
      // path:<WORKSPACES/alpha> grant must never let beta cross that boundary, and Full Access must not turn
      // the station's internal workspace tree into shared storage. Absolute paths into the caller's own
      // workspace remain usable; everything else under the workspace parent is denied before standing grants.
      if (workspaceRoot) {
        const workspaceReal = await realpathOrSelf(workspaceRoot);
        if (pathInside(real, workspaceReal)) {
          const agentId = String(o.agentId == null ? '' : o.agentId);
          // A station-owned directory (codex/, channels/, connectors/, plugins/ …) is never an agent's own
          // workspace, even for an agent whose id collides with it — those fall through to the deny below.
          if (/^[A-Za-z0-9_-]{1,40}$/.test(agentId) && !isReservedWorkspaceId(agentId)) {
            /* A CALLER WITH NO WORKSPACE FOLDER YET (crew hand-off lane, 2026-11-30): a lead or worker that never saved a file of its
               own has no <workspaces>/<agentId> folder, and realpathing it threw "possibly a dangling symlink" BEFORE the hand-off
               grant below was asked, so every file handed to a fresh agent was unreadable (GitHub #185/#189). A folder that is
               not there holds nothing of the caller's: skip only the own-workspace answer, never the grant or the deny after it. */
            let ownReal = '';
            try { ownReal = await fsp.realpath(P.join(workspaceRoot, agentId)); }
            catch (e) { if (!e || (e.code !== 'ENOENT' && e.code !== 'ENOTDIR')) throw new Error('cannot resolve filesystem path (possibly a dangling symlink): ' + P.join(workspaceRoot, agentId) + ': ' + ((e && e.message) || e)); }
            if (ownReal && pathInside(real, ownReal)) return { base: ownReal, abs: norm };
          }
          /* THE HAND-OFF EXCEPTION (2026-10-13): a READ of one EXACT file the host handed this run (a dispatched
             worker reading what the worker before it saved; a lead reading its workers' saved files). Exact real path
             only — never a folder, never a write, never a path the model named on its own. */
          if (scope === 'read' && Array.isArray(o.readGrants) && o.readGrants.length) {
            for (const g of o.readGrants) {
              if (!g || !P.isAbsolute(String(g))) continue;
              let gReal = '';
              try {
                gReal = await fsp.realpath(String(g));
                // Grants name canonical FILES at production time. Re-following a replacement symlink would lend
                // this run a different agent's file; directories and deleted/re-pointed names carry no grant.
                if (!pathInside(gReal, String(g)) || !pathInside(String(g), gReal) || !(await fsp.stat(gReal)).isFile()) continue;
              } catch (e) { continue; }
              if (gReal && pathInside(real, gReal) && pathInside(gReal, real)) return { base: P.dirname(real), abs: norm, handoff: true };
            }
          }
          /* A COPY WAS DELIVERED (crew hand-off lane, sidecar/handoff-delivery.js): a file handed to this agent earlier sits in its own
             handoff/<sender>/ folder. A later turn that names the sender's ORIGINAL path is told where its copy is — never silently
             redirected: the sender may have changed the file since, and the copy is what was handed. */
          let copyHint = '';
          try {
            const callerId = String(o.agentId == null ? '' : o.agentId);
            const parts = P.relative(workspaceReal, real).split(P.sep);
            if (/^[A-Za-z0-9_-]{1,40}$/.test(callerId) && parts.length > 1 && /^[A-Za-z0-9_-]{1,40}$/.test(parts[0])) {
              const copy = P.join(workspaceReal, callerId, 'handoff', parts[0], ...parts.slice(1));
              if ((await fsp.stat(copy)).isFile()) copyHint = ' — you hold the copy that was handed to you at ' + copy + ': use that path';
            }
          } catch (_) { copyHint = ''; }
          throw new Error('path is inside another agent workspace and cannot be shared by a project grant: ' + norm + copyHint);
        }
      }

      // 1. already under a blessed root? reads flow; the write-scope boundary is the broker's job upstream.
      for (const R of rootsFn()) {
        if (!R) continue;
        if (pathInside(real, R)) { touch(R, norm, { user: userTouch }); return { base: R, abs: norm }; }
      }
      // 1b. …or under a root the Commander approved "for this session" earlier in THIS run (o.sessionRoots: a Set the
      // caller owns per run, so it dies with the run and is never a standing grant)
      const sessionRoots = (o.sessionRoots && typeof o.sessionRoots.add === 'function') ? o.sessionRoots : null;
      if (sessionRoots) for (const R of sessionRoots) if (R && pathInside(real, R)) return { base: R, abs: norm };

      // 2. not blessed. In ASK mode only a watched, prompt-wired run may approve a new root. Full Access is
      // already the operator's authority for every non-hardline path, so it must never manufacture a prompt
      // (except for a tainted write, above: it asks a watched run, and an unattended one is refused).
      const hostWide = (fullAccess || unrestrictedHost) && !taintedWrite;
      if (taintedWrite && (surface !== 'interactive' || !prompt))
        throw new Error('this run read outside content, so it cannot write outside its workspace and trusted projects without asking: ' + norm);
      if (!hostWide && (surface !== 'interactive' || !prompt))
        throw new Error('path is outside the agent workspace and no project root grant covers it: ' + norm +
          ' — an autonomous run cannot bless a new folder; grant it from a watched session first.');

      // 3. Resolve and re-prove the proposed project boundary before either Full Access or a live answer proceeds.
      const proposed = normalizeRoot(await detectRoot(norm));
      const phr = hardlineReason(proposed, proposed);
      if (phr) throw new Error(phr);
      const proposedReal = await realpathOrSelf(proposed);
      // the referenced target must actually live under the proposed root's REAL path (symlink re-proof).
      if (!pathInside(real, proposedReal))
        throw new Error('path escapes the proposed project root via symlink: ' + norm);

      // Full Access is live and revocable, so do not silently convert it into a permanent path grant. While the
      // posture remains full every access flows here without asking; revoking it restores the ordinary path card.
      if (hostWide) return { base: proposedReal, abs: norm, fullAccess: true };

      /* BLESS THE REAL PATH. The header calls the grant key "realpath (canonical)", but normalizeRoot is only
         P.resolve — so a root reached through a symlinked ancestor (~/code -> /mnt/data/code, the ordinary
         way people arrange a dev box) was STORED un-canonical while step 1 above compares against the
         realpath. The two could never match, so "always" silently did nothing and the Commander was asked to
         bless the same folder on every single call — consent fatigue that trains people to click through the
         one prompt that widens the agent's filesystem reach. The PROMPT still names the path the Commander
         recognizes; only the recorded key is canonical. */
      if (standingYes) return { base: proposedReal, abs: norm, oneShot: true };   // asked once above, for this access
      // review2 #12: a tainted write's card names the exact file and the source, not only the folder
      const decision = await prompt(proposed, taintedWrite ? { path: norm, scope: scope, tainted: true, taintedBy: taintSource } : { path: norm, scope: scope });
      // a tainted write: any yes allows this one access and records nothing (a standing grant made after the taint
      // would outlive it)
      if (taintedWrite) {
        if (/^(?:once|session|always|full)$/.test(String(decision || ''))) return { base: proposedReal, abs: norm, oneShot: true };
        throw new Error('access to ' + norm + ' was denied');
      }
      /* "always" AND "full" both RECORD the standing root grant. "full" used to fall through to the one-time
         branch below on the reasoning that "a directory bless is never a side effect of a blanket capability
         grant" — which is still true and still enforced, because this module does not interpret the agent's
         global approval posture. But that reasoning was applied to the wrong value: `decision` here is not leaked state,
         it is the Commander's DIRECT answer to a card that names THIS folder. Treating their strongest answer
         as weaker than "Always" meant clicking "Full access" recorded nothing, so the very next file touch in
         the same folder asked again — live-caught 2026-07-27: five reads in one project folder raised five
         identical cards while the user clicked "Full access" on every one. The strongest button was the only
         one that bought nothing. Same law the connector gate learned the same week: a card that offers a grade
         must have somewhere to WRITE it, or it is a lying card that trains click-through. */
      if (decision === 'always' || decision === 'full') {
        if (!bless) throw new Error('path trust is not wired to persist a grant — denied');
        const isGit = await isGitRepoOf(proposedReal);
        const ok = await bless(proposedReal, { isGitRepo: isGit, now: now() });
        if (!ok) throw new Error('could not persist project trust — denied: ' + proposed);
        touch(proposedReal, norm, { user: userTouch });
        return { base: proposedReal, abs: norm };
      }
      // "once": allow THIS access only, without persisting a root — the next access asks again, as promised.
      if (decision === 'once') return { base: proposedReal, abs: norm };
      /* "session" (ACP's "Allow for the rest of this session", a paired phone's "for this session") is a legal consent
         word: it used to fall through to the deny below while the answering surface was told it was applied. It approves
         this access and the rest of THIS run under the same root — never a standing grant. No session store wired = once. */
      if (decision === 'session') { if (sessionRoots) sessionRoots.add(proposedReal); return { base: proposedReal, abs: norm }; }
      throw new Error('access to ' + norm + ' was denied');
    }

    return { guard, detectRoot, normalizeRoot, _internals: { pathInside, realpathDeepest, hardlineReason } };
  }

  return { makePathTrust, hardlineReason, standingFileReason, _internals: { STANDING_INSTRUCTIONS, STANDING_AUTORUN } };
});
