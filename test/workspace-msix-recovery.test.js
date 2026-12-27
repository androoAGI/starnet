/* node test/workspace-msix-recovery.test.js — a 0.13.x station an MSIX package virtualized into
   %LOCALAPPDATA%\Packages\<pkg>\LocalCache\... is found for the Recovery picker, and ONLY for it (fix plan 0.15.5 §1.5).

   Every fs read here is a scratch tree: LOCALAPPDATA is injected, never the real one, and no sidecar boots.
   Guards pinned:
     G1  the picker lists a valid MSIX station (preview: id, crew, last saved) and it is never the automatic candidate
     G2  automatic recovery does nothing with an MSIX candidate, with the current station empty AND with it valid
     G3  ERASE EVERYTHING / first-run migration never see an MSIX root (the Rust list stays without it: source test)
     G4  no MSIX data = no change: lineage evidence and the recovery inspection are exactly what they were
     G5  leftover MSIX copies + a valid current station: no new evidence row, so the Recovery gate cannot newly appear
     G6  an explicit pick copies the station; the MSIX original is byte-for-byte untouched; a valid current is never replaced */
'use strict';
const A = require('./_assert.js');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const Safety = require('../sidecar/workspace-safety.js');
const Recovery = require('../sidecar/workspace-recovery.js');
const { inspectWorkspaceLineage, requestFresh } = require('../sidecar/workspace-lineage.js');
const stationRecord = require('../sidecar/station-record.js');

const PLATFORM = 'win32';   // the MSIX layout is Windows-only; the native path module keeps the scratch fs real on every OS
const msixList = deps => (typeof Safety.msixWorkspaceCandidates === 'function' ? Safety.msixWorkspaceCandidates(deps) : []);

function save(name, id, updatedAt, marker) {
  return {
    version: 1, agentId: 'agent', updatedAt, savedAt: updatedAt,
    doc: {
      schema: 'starnet.save', version: 5, updatedAt,
      agent: { id, name }, station: { rooms: [{ id: marker }], props: [] },
      workstreams: [{ id: 'general', history: [{ role: 'user', content: marker }] }]
    }
  };
}
function write(root, rel, value) {
  const file = path.join(root, ...rel.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value, null, 2));
}
// every file under a root and its sha256: the "original is never modified" proof
function treeHash(root) {
  const rows = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else rows.push(path.relative(root, p).split(path.sep).join('/') + ':' + crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex'));
    }
  })(root);
  return rows.sort().join('\n');
}
function freshTree(label) {
  const t = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-msix-' + label + '-'));
  const local = path.join(t, 'AppData', 'Local');
  const packages = path.join(local, 'Packages');
  const msix = path.join(packages, 'StarNet.Harness_8wekyb3d8bbwe', 'LocalCache', 'Roaming', 'ai.skynet.harness', 'workspaces');
  write(msix, 'agent.save.json', save('VEGA', 'agent', 5000, 'msix-station'));
  write(msix, 'agent.roster.json', { version: 1, agents: [{ agentId: 'agent', name: 'VEGA' }, { agentId: 'a2', name: 'ORI' }, { agentId: 'a3', name: 'KAT' }] });
  write(msix, 'agent/notes.md', 'the package copy must stay byte-exact');
  // noise: a package with no LocalCache, one whose StarNet folder has no save, one with an unreadable save
  fs.mkdirSync(path.join(packages, 'Microsoft.WindowsCalculator_8wekyb3d8bbwe', 'AC'), { recursive: true });
  fs.mkdirSync(path.join(packages, 'Other.App_1', 'LocalCache', 'Local', 'StarNet', 'workspaces'), { recursive: true });
  write(path.join(packages, 'Broken.App_2', 'LocalCache', 'Local', 'Skynet', 'workspaces'), 'agent.save.json', '{not json');
  const current = path.join(local, 'StarNet', 'workspaces');
  fs.mkdirSync(current, { recursive: true });
  return { t, local, packages, msix, current, env: { LOCALAPPDATA: local, APPDATA: path.join(t, 'AppData', 'Roaming') } };
}
const cleanups = [];
function tree(label) { const x = freshTree(label); cleanups.push(x.t); return x; }

try {
  /* ---- discovery: the MSIX list, and the native list left exactly as it was ---- */
  {
    const x = tree('discover');
    const found = msixList({ fs, path, env: x.env, platform: PLATFORM });
    A.eq(found.map(p => path.relative(x.packages, p).split(path.sep).join('/')),
      ['StarNet.Harness_8wekyb3d8bbwe/LocalCache/Roaming/ai.skynet.harness/workspaces'],
      'G1: the one package root holding a VALID save is listed (no LocalCache, no save, unreadable save: not listed)');
    write(path.join(x.packages, 'StarNet.Harness_8wekyb3d8bbwe', 'LocalCache', 'Local', 'StarNet', 'workspaces'), 'agent.save.json', save('OLD', 'agent', 10, 'm2'));
    A.eq(msixList({ fs, path, env: x.env, platform: PLATFORM }).length, 2, 'G1: LocalCache/Local/StarNet/workspaces is a looked-at subpath too');
    A.eq(msixList({ fs, path, env: x.env, platform: 'linux' }), [], 'not Windows: no MSIX roots');
    A.eq(msixList({ fs, path, env: {}, platform: PLATFORM }), [], 'no LOCALAPPDATA: no MSIX roots');
    A.eq(msixList({ fs, path, env: { LOCALAPPDATA: path.join(x.t, 'nowhere') }, platform: PLATFORM }), [], 'no Packages folder: no MSIX roots, no throw');
    const native = Safety.workspaceCandidates({ path, env: x.env, platform: PLATFORM, homedir: () => x.t });
    A.ok(!native.some(p => /Packages/i.test(p)), 'G3: the native (auto-recovery / DEV guard) candidate list never names a Packages root');
  }

  /* ---- the DEV guard protects a package's station by its shape ---- */
  {
    const win = path.win32;
    const winDeps = { path: win, platform: 'win32', env: { LOCALAPPDATA: 'C:\\Users\\Ada\\AppData\\Local' }, homedir: () => 'C:\\Users\\Ada' };
    A.eq(Safety.classifyWorkspace('C:\\Users\\Ada\\AppData\\Local\\Packages\\StarNet.X_abc\\LocalCache\\Roaming\\ai.skynet.harness\\workspaces', winDeps).protected, true,
      'a DEV/QA boot can never run against an MSIX-virtualized station root');
    A.eq(Safety.classifyWorkspace('c:\\users\\ada\\appdata\\local\\packages\\starnet.x_abc\\localcache\\local\\STARNET\\workspaces\\', winDeps).protected, true,
      'the MSIX shape matches case-insensitively, trailing separator and all');
    A.eq(Safety.classifyWorkspace('C:\\Users\\Ada\\AppData\\Local\\Packages\\StarNet.X_abc\\LocalCache\\Roaming\\scratch\\workspaces', winDeps).protected, false,
      'an unrelated folder inside a package is not protected');
    A.eq(Safety.classifyWorkspace('C:\\Users\\Ada\\AppData\\Local\\Packages\\a\\b\\LocalCache\\Local\\StarNet\\workspaces', winDeps).protected, false,
      'only one package segment deep');
  }

  /* ---- G4: no MSIX data = no change ---- */
  {
    const x = tree('none');
    fs.rmSync(x.packages, { recursive: true, force: true });
    const roots = msixList({ fs, path, env: x.env, platform: PLATFORM });
    A.eq(roots, [], 'G4: no package data, no roots');
    const before = inspectWorkspaceLineage({ fs, path, platform: PLATFORM, workspaceRoot: x.current, candidateRoots: [] });
    const after = inspectWorkspaceLineage({ fs, path, platform: PLATFORM, workspaceRoot: x.current, candidateRoots: [], msixRoots: roots });
    A.eq(after, before, 'G4: lineage evidence is identical with the MSIX scan wired in (a fresh install still onboards)');
    A.eq(after.priorInstallEvidence, false, 'G4: a genuine first run stays a first run');
    const i0 = Recovery.inspectCandidates({ fs, path, platform: PLATFORM, home: x.t, workspaceRoot: x.current, candidateRoots: [] });
    const i1 = Recovery.inspectCandidates({ fs, path, platform: PLATFORM, home: x.t, workspaceRoot: x.current, candidateRoots: [], explicitOnlyRoots: roots });
    A.eq(Recovery.publicInspection(i1), Recovery.publicInspection(i0), 'G4: the recovery inspection is identical');
  }

  /* ---- G1 + lineage: an empty native install with an MSIX station opens the gate and lists it, never automatically ---- */
  {
    const x = tree('empty');
    const roots = msixList({ fs, path, env: x.env, platform: PLATFORM });
    const lineage = inspectWorkspaceLineage({ fs, path, platform: PLATFORM, workspaceRoot: x.current, candidateRoots: [], msixRoots: roots });
    A.eq(lineage.priorInstallEvidence, true, 'G1: an empty native workspace with an MSIX station is held on the Recovery gate (no onboarding over it)');
    A.eq(lineage.evidence.map(r => r.kind), ['msix-workspace'], 'G1: the evidence names its MSIX source');
    const listed = lineage.evidence.filter(r => r.kind === 'msix-workspace').map(r => r.root);
    const inspection = Recovery.inspectCandidates({ fs, path, platform: PLATFORM, home: x.t, workspaceRoot: x.current, candidateRoots: [], explicitOnlyRoots: listed });
    const pub = Recovery.publicInspection(inspection);
    A.eq(pub.recoverableCount, 1, 'G1: the MSIX station appears in the Recovery list');
    const row = pub.candidates[0] || {};
    A.eq([row.stationName, row.stationId, row.crewCount, row.updatedAt, row.explicitOnly], ['VEGA', 'agent', 3, 5000, true],
      'G1: preview carries name, station id, crew count, last saved, and the explicit-only mark');
    A.eq(pub.automaticCandidateId, null, 'G1: an MSIX candidate is never preselected as the automatic one');
    A.ok(String(row.displayRoot).startsWith('~') && JSON.stringify(pub).indexOf(x.t) < 0, 'G1: the listed path is home-redacted');

    // START FRESH from this gate acknowledges the MSIX root, so the clean station's next boot does not loop back here
    const fresh = requestFresh({ fs, path, platform: PLATFORM, workspaceRoot: x.current, candidateRoots: [], msixRoots: roots, now: () => 7000, buildVersion: 't' });
    A.eq(fresh.ok, true, 'START FRESH request accepted');
    A.ok((fresh.acknowledgedRoots || []).some(r => stationRecord.sameRoot(r, roots[0], path, PLATFORM)), 'START FRESH acknowledges the MSIX root it showed');
    fs.unlinkSync(Recovery._internals.freshRequestFile(x.current, path));
  }

  /* ---- G2 (a): auto-recovery with an EMPTY current workspace and an MSIX station does nothing ---- */
  {
    const x = tree('auto-empty');
    const roots = msixList({ fs, path, env: x.env, platform: PLATFORM });
    const msixBefore = treeHash(x.msix);
    const r = Recovery.applyPendingRecovery({ fs, path, platform: PLATFORM, home: x.t, workspaceRoot: x.current, candidateRoots: [],
      explicitOnlyRoots: roots, auto: true, scratchRoots: [], now: () => 2000 });
    A.eq(r.applied, false, 'G2a: auto recovery did not apply an MSIX station into an empty workspace');
    A.eq(fs.existsSync(path.join(x.current, 'agent.save.json')), false, 'G2a: no save was copied in');
    A.eq(fs.existsSync(Recovery._internals.requestFile(x.current, path)), false, 'G2a: no recovery request was written');
    A.eq(treeHash(x.msix), msixBefore, 'G2a: the MSIX original is untouched');
  }

  /* ---- G2 (b): auto-recovery with a VALID current station and an MSIX station does nothing ---- */
  {
    const x = tree('auto-valid');
    write(x.current, 'agent.save.json', save('NOVA', 'agent', 9000, 'native-station'));
    const roots = msixList({ fs, path, env: x.env, platform: PLATFORM });
    const currentBefore = treeHash(x.current), msixBefore = treeHash(x.msix);
    const r = Recovery.applyPendingRecovery({ fs, path, platform: PLATFORM, home: x.t, workspaceRoot: x.current, candidateRoots: [],
      explicitOnlyRoots: roots, auto: true, scratchRoots: [], now: () => 2000 });
    A.eq(r.applied, false, 'G2b: auto recovery left the valid current station alone');
    A.eq(treeHash(x.current), currentBefore, 'G2b: the current station is byte-identical');
    A.eq(treeHash(x.msix), msixBefore, 'G2b: the MSIX original is untouched');

    /* ---- G5: leftover MSIX copies + a valid current station: no new evidence, no new list row ---- */
    const without = inspectWorkspaceLineage({ fs, path, platform: PLATFORM, workspaceRoot: x.current, candidateRoots: [] });
    const withMsix = inspectWorkspaceLineage({ fs, path, platform: PLATFORM, workspaceRoot: x.current, candidateRoots: [], msixRoots: roots });
    A.eq(withMsix.evidence, without.evidence, 'G5: a valid current station sees exactly the evidence it saw before (no msix-workspace row)');
    A.eq(withMsix.evidence.some(r => r.kind === 'msix-workspace'), false, 'G5: the MSIX root is not evidence while a station lives here');
  }

  /* ---- G2 (c): a native legacy station and an MSIX one: auto imports ONLY the native one and never records the MSIX root ---- */
  {
    const x = tree('auto-both');
    const legacy = path.join(x.env.APPDATA, 'ai.skynet.harness', 'workspaces');
    write(legacy, 'agent.save.json', save('LYRA', 'agent', 3000, 'legacy-station'));
    const roots = msixList({ fs, path, env: x.env, platform: PLATFORM });
    const msixBefore = treeHash(x.msix);
    const r = Recovery.applyPendingRecovery({ fs, path, platform: PLATFORM, home: x.t, workspaceRoot: x.current, candidateRoots: [legacy],
      explicitOnlyRoots: roots, auto: true, scratchRoots: [], now: () => 2000 });
    A.eq(r.applied, true, 'G2c: the one unambiguous native legacy station still self-heals (unchanged behavior)');
    A.eq(JSON.parse(fs.readFileSync(path.join(x.current, 'agent.save.json'), 'utf8')).doc.agent.name, 'LYRA', 'G2c: the native station, never the MSIX one');
    const record = stationRecord.read({ fs, path, platform: PLATFORM, now: () => 2100, workspaceRoot: x.current });
    A.eq(record.acknowledges(roots[0]), false, 'G2c: the automatic import never even recorded the MSIX root');
    A.eq(treeHash(x.msix), msixBefore, 'G2c: the MSIX original is untouched');
  }

  /* ---- G6: the Commander's explicit pick copies the MSIX station; the original stays byte-exact ---- */
  {
    const x = tree('explicit');
    const roots = msixList({ fs, path, env: x.env, platform: PLATFORM });
    const msixBefore = treeHash(x.msix);
    const inspection = Recovery.inspectCandidates({ fs, path, platform: PLATFORM, home: x.t, workspaceRoot: x.current, candidateRoots: [], explicitOnlyRoots: roots });
    const pick = inspection.candidates.find(row => row.recoverable) || {};
    const req = Recovery.requestRecovery({ fs, path, platform: PLATFORM, home: x.t, workspaceRoot: x.current, candidateRoots: [], explicitOnlyRoots: roots,
      inspection, candidateId: pick.id, now: () => 2000 });
    A.eq(req.ok, true, 'G6: the picked MSIX candidate makes a pending recovery request');
    // the next boot: the same call index.js makes (auto on, every MSIX root as explicit-only)
    const r = Recovery.applyPendingRecovery({ fs, path, platform: PLATFORM, home: x.t, workspaceRoot: x.current, candidateRoots: [],
      explicitOnlyRoots: roots, auto: true, scratchRoots: [], now: () => 3000 });
    A.eq(r.applied, true, 'G6: the requested MSIX station is activated at the next boot');
    A.eq(JSON.parse(fs.readFileSync(path.join(x.current, 'agent.save.json'), 'utf8')).doc.agent.name, 'VEGA', 'G6: the MSIX station is now the current one');
    A.eq(fs.readFileSync(path.join(x.current, 'agent', 'notes.md'), 'utf8'), 'the package copy must stay byte-exact', 'G6: the whole generation came across');
    const receipt = JSON.parse(fs.readFileSync(path.join(x.current, '.migration-receipt.json'), 'utf8'));
    A.ok(receipt.sourceRoots.length === 1 && stationRecord.sameRoot(receipt.sourceRoots[0], roots[0], path, PLATFORM), 'G6: the receipt names the MSIX source');
    A.eq(treeHash(x.msix), msixBefore, 'G6: recovery COPIED: the MSIX original is byte-for-byte unchanged and still there');
    const after = inspectWorkspaceLineage({ fs, path, platform: PLATFORM, workspaceRoot: x.current, candidateRoots: [], msixRoots: roots });
    A.eq(after.evidence.map(r => r.kind), ['current-workspace'], 'G6: once recovered, the MSIX copy is no longer evidence');
  }

  /* ---- G6: an explicit request never replaces a valid current station (alreadyRecovered kept) ---- */
  {
    const x = tree('explicit-valid');
    const roots = msixList({ fs, path, env: x.env, platform: PLATFORM });
    const inspection = Recovery.inspectCandidates({ fs, path, platform: PLATFORM, home: x.t, workspaceRoot: x.current, candidateRoots: [], explicitOnlyRoots: roots });
    const pick = inspection.candidates.find(row => row.recoverable) || {};
    Recovery.requestRecovery({ fs, path, platform: PLATFORM, home: x.t, workspaceRoot: x.current, candidateRoots: [], explicitOnlyRoots: roots, inspection, candidateId: pick.id, now: () => 2000 });
    write(x.current, 'agent.save.json', save('NOVA', 'agent', 9000, 'native-station'));   // a station was founded before the restart
    const currentBefore = treeHash(x.current);
    const r = Recovery.applyPendingRecovery({ fs, path, platform: PLATFORM, home: x.t, workspaceRoot: x.current, candidateRoots: [],
      explicitOnlyRoots: roots, auto: true, scratchRoots: [], now: () => 3000 });
    A.eq([r.applied, r.alreadyRecovered], [false, true], 'G6: a valid current station refuses the MSIX replacement');
    A.eq(treeHash(x.current), currentBefore, 'G6: the current station is byte-identical');
  }

  /* ---- G3: the shell's migration and ERASE EVERYTHING list never gains an MSIX root (source lock) ---- */
  {
    const { readTauriSource } = require('./helpers/tauri-source.js');
    const rs = readTauriSource();
    const start = rs.search(/fn\s+legacy_workspace_paths\s*\(/);
    const end = start >= 0 ? rs.indexOf('\n}\n', start) : -1;
    const body = start >= 0 && end > start ? rs.slice(start, end) : '';
    A.ok(body.length > 0, 'G3: legacy_workspace_paths found in main.rs');
    A.ok(!/Packages|LocalCache/i.test(body), 'G3: legacy_workspace_paths (first-run migration, START FRESH ack, ERASE EVERYTHING) never names an MSIX root');
    A.ok(!/"Packages"|"LocalCache"/.test(rs), 'G3: no shell code joins a Packages/LocalCache path at all');
  }

  /* ---- the composition root wires it explicit-only ---- */
  {
    const { readSidecarSource } = require('./helpers/source');
    const index = readSidecarSource();
    A.ok(/const MSIX_RECOVERY_ROOTS = DEV_MODE \? \[\] : msixWorkspaceCandidates\(/.test(index), 'index: DEV/QA never scans packages');
    A.ok(/applyPendingRecovery\(\{[\s\S]{0,400}?explicitOnlyRoots: MSIX_RECOVERY_ROOTS/.test(index), 'index: the boot apply gets the MSIX roots as explicit-only');
    A.ok(/explicitOnlyRoots: LISTED_MSIX_ROOTS/.test(index) && /LISTED_MSIX_ROOTS = workspaceLineage\.evidence\.filter\(row => row\.kind === 'msix-workspace'\)/.test(index),
      'index: the picker lists exactly the MSIX roots lineage counted as evidence');
    A.ok(!/candidateRoots:[^,\n]*MSIX|RECOVERY_CANDIDATE_ROOTS\s*=[^;]*MSIX|\.concat\([^)\n]*MSIX/.test(index), 'index: the MSIX roots never join the automatic candidate list');
  }
} finally {
  for (const t of cleanups) { try { fs.rmSync(t, { recursive: true, force: true }); } catch (_) {} }
}

A.report('workspace-msix-recovery.test');
