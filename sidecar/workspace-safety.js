/* sidecar/workspace-safety.js — identify canonical user-data roots that DEV/QA must never mutate. */
'use strict';

function normalize(value, path, platform) {
  let out = path.resolve(String(value || ''));
  const root = path.parse(out).root;
  while (out.length > root.length && /[\\\/]$/.test(out)) out = out.slice(0, -1);
  return platform === 'win32' ? out.toLowerCase() : out;
}

function workspaceCandidates(deps) {
  const d = deps || {};
  const path = d.path;
  const env = d.env || {};
  const platform = String(d.platform || '');
  const homedir = typeof d.homedir === 'function' ? d.homedir : function () { return ''; };
  if (!path || typeof path.join !== 'function') throw new Error('workspace-safety: an injected path is required');
  const bases = [env.LOCALAPPDATA, env.APPDATA, env.XDG_DATA_HOME];
  const home = String(homedir() || '');
  // Tauri's stable macOS app-data root is ~/Library/Application Support/<bundle-id>. Manual sidecar boots
  // used the generic POSIX ~/.local/share fallback instead. Inspect/protect BOTH so the desktop can recover
  // the stranded root and the two launch modes can never silently become separate stations again.
  if (home && platform === 'darwin') bases.push(path.join(home, 'Library', 'Application Support'));
  if (home) bases.push(path.join(home, '.local', 'share'));
  const out = [];
  for (const base of bases.filter(Boolean)) {
    for (const app of ['StarNet', 'Skynet', 'ai.skynet.harness']) {
      const candidate = path.join(String(base), app, 'workspaces');
      if (!out.some(existing => normalize(existing, path, platform) === normalize(candidate, path, platform))) out.push(candidate);
    }
  }
  return out;
}

/* MSIX-VIRTUALIZED STATIONS (fix plan 0.15.5 §1.5). A StarNet 0.13.x that ran inside an MSIX package had its
   AppData writes redirected by Windows into %LOCALAPPDATA%\Packages\<package>\LocalCache\{Roaming,Local}\..., so a
   later native install never sees that station: none of the roots above look there, and the shell's one-shot first-run
   migration (src-tauri legacy_workspace_paths) does not either. These roots are EXPLICIT-ONLY: the sidecar lists them
   for the Commander's Recovery picker and never hands them to automatic recovery, the shell's migration or ERASE
   EVERYTHING (the Rust list stays without them, on purpose: an erase would delete the package's copy and the
   first-run migration would auto-copy it). Recovery copies; the package's original is never modified. */
const MSIX_SUBPATHS = [
  ['Roaming', 'ai.skynet.harness', 'workspaces'],
  ['Local', 'StarNet', 'workspaces'],
  ['Local', 'Skynet', 'workspaces']
];
const MSIX_MAX_PACKAGES = 2048;   // a Packages folder is a few hundred entries; the bound keeps a pathological one cheap

// The MSIX roots that hold a valid station save. Windows only; every read goes through the injected fs, and isValid
// (default: workspace-recovery.js readRootCandidate) decides what a valid save is, so the picker and this list agree.
function msixWorkspaceCandidates(deps) {
  const d = deps || {};
  const fs = d.fs, path = d.path, env = d.env || {};
  if (String(d.platform || '') !== 'win32' || !env.LOCALAPPDATA) return [];
  if (!fs || !path || typeof path.join !== 'function') throw new Error('workspace-safety: an injected fs and path are required');
  const isValid = typeof d.isValid === 'function' ? d.isValid : function (root) {
    const found = require('./workspace-recovery.js').readRootCandidate(root, { fs: fs, path: path });
    return !!(found && found.recoverable);
  };
  const packages = path.join(String(env.LOCALAPPDATA), 'Packages');
  let entries = [];
  try { if (fs.existsSync(packages)) entries = fs.readdirSync(packages, { withFileTypes: true }); }
  catch (e) { require('./failopen.js').note('recovery.msix.list', e); return []; }
  const out = [];
  for (const entry of entries.slice(0, MSIX_MAX_PACKAGES)) {
    if (!entry || typeof entry.isDirectory !== 'function' || !entry.isDirectory()) continue;   // a link is never followed
    const cache = path.join(packages, String(entry.name), 'LocalCache');
    try {
      if (!fs.existsSync(cache)) continue;
      for (const sub of MSIX_SUBPATHS) {
        const candidate = path.join(cache, ...sub);
        if (fs.existsSync(candidate) && isValid(candidate)) out.push(candidate);
      }
    } catch (e) { require('./failopen.js').note('recovery.msix.package', e); }
  }
  return out;
}

// The same shape as a path rule, for the DEV guard: a DEV/QA boot never runs against a package's virtualized station.
function isMsixWorkspace(root, path, env, platform) {
  if (platform !== 'win32' || !env.LOCALAPPDATA) return false;
  const rel = path.relative(normalize(path.join(String(env.LOCALAPPDATA), 'Packages'), path, platform), normalize(root, path, platform));
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return false;
  const parts = rel.split(/[\\/]+/).filter(Boolean);
  return parts.length === 5 && parts[1] === 'localcache' &&
    MSIX_SUBPATHS.some(sub => sub.every((seg, i) => parts[2 + i] === seg.toLowerCase()));
}

function classifyWorkspace(root, deps) {
  const d = deps || {};
  const path = d.path;
  const env = d.env || {};
  const platform = String(d.platform || '');
  const homedir = typeof d.homedir === 'function' ? d.homedir : function () { return ''; };
  if (!path || typeof path.resolve !== 'function' || typeof path.join !== 'function') {
    throw new Error('workspace-safety: an injected path is required');
  }
  const candidates = workspaceCandidates({ path: path, env: env, platform: platform, homedir: homedir });
  const actual = normalize(root, path, platform);
  for (const candidate of candidates) {
    if (actual === normalize(candidate, path, platform)) {
      return { protected: true, root: path.resolve(String(root)), matched: path.resolve(candidate) };
    }
  }
  if (isMsixWorkspace(root, path, env, platform)) return { protected: true, root: path.resolve(String(root)), matched: path.resolve(String(root)) };
  return { protected: false, root: path.resolve(String(root)), matched: '' };
}

module.exports = { classifyWorkspace: classifyWorkspace, workspaceCandidates: workspaceCandidates, msixWorkspaceCandidates: msixWorkspaceCandidates };
