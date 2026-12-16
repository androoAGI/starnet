/* W0 advertised-claims authority: finite inventory, source lock, live locators, and
   separate planning/terminal verdicts.
   Needs FULL git history: claims.json releaseSurface.sourceCommit must be proven an
   ancestor of the candidate commit. A shallow clone cannot prove that, so this test
   SKIPs with the unshallow command instead of failing test:fast. */
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const A = require('./_assert.js');

const TEST_ONLY_LEDGER_OVERRIDE = 'TEST_ONLY_UNCOMMITTED_LEDGER_FIXTURE';

(async () => {
  const repoRoot = path.resolve(__dirname, '..');
  let shallow = false;
  try {
    shallow = execFileSync('git', ['rev-parse', '--is-shallow-repository'], { cwd: repoRoot, encoding: 'utf8' }).trim() === 'true';
  } catch (_) { /* not a Git checkout: let the assertions below report the real failure */ }
  if (shallow) {
    console.log('SKIP: qa-product-perfect-claims.test needs full git history to prove claims.json source-commit ancestry (shallow clone); run: git fetch --unshallow');
    return;
  }

  const {
    buildReleaseSurface,
    discoverReleaseSurface,
    inspectClaimsAuthority,
    trackedPathsAtCommit,
    validateClaimsLedger
  } = await import('../scripts/qa/product-perfect/claims.mjs');
  const ledgerFile = path.join(repoRoot, 'qa', 'product-perfect', 'claims.json');
  const ledgerBytes = fs.readFileSync(ledgerFile);
  const ledger = JSON.parse(ledgerBytes.toString('utf8'));
  const clone = value => JSON.parse(JSON.stringify(value));

  /* Daily test:fast runs HEAD with skipSurfaceLock:true so ordinary frontend/doc edits never force a
     402-file claims.json re-lock commit on every lane, while still enforcing schema integrity, Git-blob
     anti-forgery, ancestry, all 37 claim surfaceLocators, and all authorityChecks at HEAD.
     The strict 402-file SHA-256 surface freeze remains the default of inspectClaimsAuthority() and
     claims.mjs CLI (enforced by release:preflight, release:ritual, qa:product-perfect, and
     release-train.yml) and is exercised directly below against releaseSurface.sourceCommit. */
  const inspected = inspectClaimsAuthority({ repoRoot, skipSurfaceLock: true });
  A.eq(inspected.planning.ok, true, 'tracked finite claims audit passes planning authority');
  A.eq(inspected.planning.status, 'PASS', 'planning status is explicitly PASS');
  A.eq(inspected.terminal.ok, false, 'open and unlabelled claims block terminal authority');
  A.eq(inspected.terminal.status, 'BLOCKED', 'terminal status is explicitly BLOCKED');
  A.eq(ledger.claims.length, 37, 'the reviewed inventory is 37 normalized material claim families');
  A.eq(new Set(ledger.claims.map(row => row.id)).size, 37, 'claim IDs are unique');
  A.ok(inspected.terminal.reasons.some(reason => /claim/i.test(reason)), 'terminal explains open claim work');
  A.ok(inspected.terminal.reasons.some(reason => /wave verdict/i.test(reason)), 'terminal explains open grep-verdict work');
  A.ok(/^[0-9a-f]{40}$/.test(inspected.candidateCommit), 'runtime authority returns the exact candidate commit');
  A.eq(inspected.candidateCommit, execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repoRoot, encoding: 'utf8' }).trim(), 'default inspection derives the current Git HEAD');
  A.eq(inspected.sourceCommit, ledger.releaseSurface.sourceCommit, 'runtime authority returns the accepted manifest source commit');
  A.ok(/^[0-9a-f]{64}$/.test(inspected.manifestDigest), 'runtime authority returns a deterministic manifest digest');
  A.ok(/^[0-9a-f]{64}$/.test(inspected.surfaceDigest), 'runtime authority returns a deterministic surface digest');
  A.ok(/^[0-9a-f]{64}$/.test(inspected.candidateLedgerSha256), 'runtime authority returns the raw candidate ledger SHA-256');
  A.ok(/^[0-9a-f]{64}$/.test(inspected.candidateLedgerDigest), 'runtime authority returns the canonical candidate ledger digest');
  A.eq(inspected.candidateLedgerDigest, inspected.manifestDigest, 'default manifest digest is derived from the candidate ledger blob');
  A.eq(inspected.ledgerSource, 'candidate-git-blob', 'default authority names the candidate Git blob as its ledger source');
  A.ok(inspected.candidateCommit !== inspected.sourceCommit, 'an unrelated descendant commit is allowed when every locked byte and locator stays exact');
  const inspectedAgain = inspectClaimsAuthority({ repoRoot, skipSurfaceLock: true });
  A.eq(inspectedAgain.candidateLedgerSha256, inspected.candidateLedgerSha256, 'raw candidate-ledger SHA is deterministic');
  A.eq(inspectedAgain.manifestDigest, inspected.manifestDigest, 'canonical manifest digest is deterministic');

  const equalObjectInjection = inspectClaimsAuthority({ repoRoot, ledger: clone(ledger), skipSurfaceLock: true });
  A.eq(equalObjectInjection.planning.ok, true, 'a canonical-equal injected object cannot change candidate authority');
  A.eq(equalObjectInjection.ledgerSource, 'candidate-git-blob', 'equal object injection still uses the candidate blob');
  const equalRawInjection = inspectClaimsAuthority({ repoRoot, ledgerBytes, skipSurfaceLock: true });
  A.eq(equalRawInjection.planning.ok, true, 'raw candidate ledger bytes are accepted as an equality assertion');

  const lockedCommit = ledger.releaseSurface.sourceCommit;
  const allGreenForgery = clone(ledger);
  for (const claim of allGreenForgery.claims) {
    claim.verdict = 'SHIPPED';
    claim.disposition = 'PROVEN';
    claim.liveProof = claim.liveProofRequired ? 'PROVEN' : 'NOT_REQUIRED';
  }
  for (const verdict of allGreenForgery.waveVerdicts) {
    verdict.verdict = 'SHIPPED';
    verdict.disposition = 'PROVEN';
  }
  const reproducedExploit = inspectClaimsAuthority({
    repoRoot,
    candidateCommit: lockedCommit,
    ledger: allGreenForgery,
    testOnlyLedgerOverride: TEST_ONLY_LEDGER_OVERRIDE
  });
  A.eq(reproducedExploit.planning.ok, true, 'test-only seam reproduces the formerly accepted forged manifest under strict surface lock');
  A.eq(reproducedExploit.terminal.ok, true, 'test-only seam proves the forged statuses would otherwise turn terminal green');
  const skippedCannotTerminal = inspectClaimsAuthority({
    repoRoot,
    ledger: allGreenForgery,
    testOnlyLedgerOverride: TEST_ONLY_LEDGER_OVERRIDE,
    skipSurfaceLock: true
  });
  A.eq(skippedCannotTerminal.planning.ok, true, 'skipSurfaceLock keeps planning checks green on valid locators');
  A.eq(skippedCannotTerminal.terminal.ok, false, 'skipSurfaceLock can never satisfy terminal product authority');
  A.ok(skippedCannotTerminal.terminal.reasons.some(reason => /surface lock was skipped/.test(reason)), 'skipped surface lock is reported as a terminal blocker');
  const blockedExploit = inspectClaimsAuthority({ repoRoot, ledger: allGreenForgery, skipSurfaceLock: true });
  A.eq(blockedExploit.planning.ok, false, 'production inspection rejects the all-green forged manifest');
  A.eq(blockedExploit.terminal.ok, false, 'the all-green forged manifest cannot produce terminal PASS');
  A.ok(blockedExploit.planning.reasons.some(reason => /ledger object does not match/.test(reason)), 'forged object rejection identifies candidate-ledger mismatch');
  A.eq(blockedExploit.manifestDigest, inspected.manifestDigest, 'rejected injection cannot alter the manifest digest used by production authority');

  const rawForgery = Buffer.from(ledgerBytes);
  rawForgery[rawForgery.length - 2] = rawForgery[rawForgery.length - 2] === 0x20 ? 0x21 : 0x20;
  const blockedRaw = inspectClaimsAuthority({ repoRoot, ledgerBytes: rawForgery, skipSurfaceLock: true });
  A.eq(blockedRaw.planning.ok, false, 'production inspection rejects raw ledger bytes that differ from the candidate blob');
  A.ok(blockedRaw.planning.reasons.some(reason => /ledger bytes do not match/.test(reason)), 'raw byte mismatch is explicit');

  const ambientRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'starnet-claims-ambient-'));
  try {
    const ambientRepo = path.join(ambientRoot, 'repo');
    execFileSync('git', ['clone', '--shared', '--no-checkout', repoRoot, ambientRepo], { stdio: 'ignore' });
    const ambientLedger = path.join(ambientRepo, 'qa', 'product-perfect', 'claims.json');
    fs.mkdirSync(path.dirname(ambientLedger), { recursive: true });
    fs.writeFileSync(ambientLedger, JSON.stringify(allGreenForgery, null, 2));
    const ambientInspection = inspectClaimsAuthority({ repoRoot: ambientRepo, skipSurfaceLock: true });
    A.eq(ambientInspection.planning.ok, true, 'ambient working-tree ledger drift cannot replace the candidate blob');
    A.eq(ambientInspection.terminal.ok, false, 'ambient all-green drift cannot turn candidate terminal authority green');
    A.eq(ambientInspection.candidateLedgerSha256, inspected.candidateLedgerSha256, 'ambient drift preserves the exact candidate ledger SHA');
    A.eq(ambientInspection.ledgerSource, 'candidate-git-blob', 'ambient drift still reports candidate Git authority');
  } finally {
    fs.rmSync(ambientRoot, { recursive: true, force: true });
  }

  const surface = discoverReleaseSurface(repoRoot);
  A.ok(surface.length > 150, 'release surface includes all tracked frontend JS/HTML/CSS plus marketed docs');
  A.ok(surface.includes('frontend/index.html'), 'frontend HTML is source-locked');
  A.ok(surface.includes('frontend/css/app.css'), 'frontend CSS generated copy is source-locked');
  A.ok(surface.includes('README.md') && surface.includes('docs/DOWNLOAD_PAGE.md'), 'marketed docs are source-locked');
  const refreshed = buildReleaseSurface(repoRoot, { candidateCommit: lockedCommit });
  A.eq(refreshed.files, ledger.releaseSurface.files, 'read-only refresh helper reproduces the exact tracked file lock at sourceCommit');
  A.eq(refreshed.pathSetSha256, ledger.releaseSurface.pathSetSha256, 'read-only refresh helper reproduces the path-set hash');
  A.eq(refreshed.sourceCommit, lockedCommit, 'read-only refresh helper stamps the accepted source snapshot');
  const strictAtSource = inspectClaimsAuthority({
    repoRoot,
    candidateCommit: lockedCommit,
    ledger: clone(ledger),
    testOnlyLedgerOverride: TEST_ONLY_LEDGER_OVERRIDE
  });
  A.eq(strictAtSource.planning.ok, true, 'strict surface lock passes at the ledger sourceCommit');

  const duplicate = clone(ledger);
  duplicate.claims[1].id = duplicate.claims[0].id;
  A.eq(validateClaimsLedger(duplicate, { repoRoot }).ok, false, 'duplicate claim IDs are rejected');

  const missingDomain = clone(ledger);
  missingDomain.claims = missingDomain.claims.filter(row => row.domain !== 'release');
  A.eq(validateClaimsLedger(missingDomain, { repoRoot }).ok, false, 'a missing required claim domain is rejected');

  const droppedFamily = clone(ledger);
  droppedFamily.claims.splice(1, 1);
  droppedFamily.expectedClaimCount = droppedFamily.claims.length;
  A.eq(validateClaimsLedger(droppedFamily, { repoRoot }).ok, false, 'a reviewed claim family cannot be silently dropped');

  const changedBytes = clone(ledger);
  changedBytes.releaseSurface.files[0].sha256 = '0'.repeat(64);
  A.eq(inspectClaimsAuthority({
    repoRoot,
    candidateCommit: lockedCommit,
    ledger: changedBytes,
    testOnlyLedgerOverride: TEST_ONLY_LEDGER_OVERRIDE
  }).planning.ok, false, 'changed reviewed bytes force re-audit under strict surface lock');

  const addedSurface = clone(ledger);
  A.eq(inspectClaimsAuthority({
    repoRoot,
    candidateCommit: lockedCommit,
    ledger: addedSurface,
    testOnlyLedgerOverride: TEST_ONLY_LEDGER_OVERRIDE,
    surfacePaths: ledger.releaseSurface.files.map(row => row.path).concat('frontend/app/new-unreviewed-surface.js')
  }).planning.ok, false, 'new tracked release-surface paths force re-audit under strict surface lock');

  const badLocator = clone(ledger);
  badLocator.claims[0].surfaceLocators[0].needle = '__missing_surface_copy__';
  A.eq(inspectClaimsAuthority({
    repoRoot,
    ledger: badLocator,
    testOnlyLedgerOverride: TEST_ONLY_LEDGER_OVERRIDE,
    skipSurfaceLock: true
  }).planning.ok, false, 'stale user-facing locator is rejected');

  const textTracked = trackedPathsAtCommit(repoRoot, 'HEAD')
    .filter(p => !/\.(?:png|jpe?g|webp|gif|ico|icns|bmp|wav|ogg|mp3|woff2?|ttf|otf|exe|dll|node|pdf|zip)$/i.test(p));
  const absenceClaim = ledger.claims.find(row => row.authorityChecks.some(check => check.kind === 'absent' && check.path));
  A.ok(!!absenceClaim, 'inventory contains machine-checked file absence authority');
  if (absenceClaim) {
    const check = absenceClaim.authorityChecks.find(item => item.kind === 'absent' && item.path);
    const realRead = relative => fs.readFileSync(path.join(repoRoot, relative));
    const injected = inspectClaimsAuthority({
      repoRoot,
      ledger,
      readFile: relative => relative === check.path
        ? Buffer.concat([realRead(relative), Buffer.from('\n' + check.needles[0] + '\n')])
        : realRead(relative),
      trackedPaths: textTracked,
      skipSurfaceLock: true
    });
    A.eq(injected.planning.ok, false, 'an absence escape turns the planning authority red');
    A.ok(injected.planning.reasons.some(reason => /absence escaped/.test(reason)), 'absence escape is named explicitly');
  }

  // Daily-lane drift proof: modifying/adding/removing non-locator surface files passes skipSurfaceLock:true
  // (no per-lane claims.json re-lock needed), still fails if a real claim locator breaks, and fails strict mode.
  {
    const realRead = relative => fs.readFileSync(path.join(repoRoot, relative));
    const locatorPaths = new Set(ledger.claims.flatMap(c => (c.surfaceLocators || []).map(l => l.path)));
    const checkPaths = new Set([
      ...ledger.claims, ...ledger.waveVerdicts, ...ledger.doNotRebuild
    ].flatMap(r => (r.authorityChecks || []).map(c => c.path).filter(Boolean)));
    const nonLocatorFile = ledger.releaseSurface.files.find(f => surface.includes(f.path) && !locatorPaths.has(f.path) && !checkPaths.has(f.path) && /^frontend\/app\/.+\.js$/.test(f.path));
    A.ok(!!nonLocatorFile, 'fixture: found a non-locator frontend file for drift proof');
    if (nonLocatorFile) {
      const addedFile = 'frontend/app/daily-lane-addition.js';
      const driftedPaths = surface.filter(p => p !== nonLocatorFile.path).concat(addedFile).sort();
      const driftedTracked = textTracked.filter(p => p !== nonLocatorFile.path).concat(addedFile).sort();
      const driftedRead = relative => {
        if (relative === addedFile) return Buffer.from('// daily lane addition\n');
        if (relative === 'frontend/index.html') return Buffer.concat([realRead(relative), Buffer.from('\n<!-- daily edit -->\n')]);
        if (relative === nonLocatorFile.path) throw new Error('ENOENT removed on lane');
        return realRead(relative);
      };
      const daily = inspectClaimsAuthority({
        repoRoot,
        readFile: driftedRead,
        surfacePaths: driftedPaths,
        trackedPaths: driftedTracked,
        skipSurfaceLock: true
      });
      A.eq(daily.planning.ok, true, 'daily skipSurfaceLock passes when frontend files change, are added, or are removed without re-locking claims.json (' + daily.planning.reasons.join('; ') + ')');
      A.eq(daily.terminal.ok, false, 'daily skipSurfaceLock never grants terminal authority');

      // Breaking an actual advertised claim locator STILL fails daily skipSurfaceLock
      const brokenLocator = ledger.claims[0].surfaceLocators[0];
      const brokenDaily = inspectClaimsAuthority({
        repoRoot,
        readFile: relative => relative === brokenLocator.path
          ? Buffer.from(realRead(relative).toString('utf8').split(brokenLocator.needle).join('__removed_copy__'))
          : driftedRead(relative),
        surfacePaths: driftedPaths,
        trackedPaths: driftedTracked,
        skipSurfaceLock: true
      });
      A.eq(brokenDaily.planning.ok, false, 'daily skipSurfaceLock still rejects a broken claim locator');
      A.ok(brokenDaily.planning.reasons.some(r => /locator missing/.test(r)), 'broken claim locator is reported explicitly');

      const strict = inspectClaimsAuthority({
        repoRoot,
        readFile: driftedRead,
        surfacePaths: driftedPaths,
        trackedPaths: driftedTracked
      });
      A.eq(strict.planning.ok, false, 'strict release mode still blocks when frontend files drift without a claims.json re-lock');
      A.ok(strict.planning.reasons.some(r => /path-set changed/.test(r)) && strict.planning.reasons.some(r => /bytes changed/.test(r)), 'strict mode reports both path-set and byte drift');
    }
  }

  const handAuthored = clone(ledger);
  delete handAuthored.releaseSurface.pathSetSha256;
  A.eq(inspectClaimsAuthority({
    repoRoot,
    ledger: handAuthored,
    testOnlyLedgerOverride: TEST_ONLY_LEDGER_OVERRIDE,
    skipSurfaceLock: true
  }).planning.ok, false, 'hand-authored unlocked evidence is rejected');

  const fakeExperimentalLabel = clone(ledger);
  const experimental = fakeExperimentalLabel.claims.find(row => row.disposition === 'EXPERIMENTAL');
  experimental.experimentalLabel.visible = true;
  A.eq(validateClaimsLedger(fakeExperimentalLabel, { repoRoot }).ok, false, 'experimental status cannot be made terminal-visible by flipping a boolean over an absence check');

  const marketingExperimentalLabel = clone(ledger);
  const marketingExperimental = marketingExperimentalLabel.claims.find(row => row.disposition === 'EXPERIMENTAL');
  marketingExperimental.experimentalLabel = {
    visible: true,
    check: { kind: 'contains', path: 'README.md', needle: 'StarNet' }
  };
  A.eq(validateClaimsLedger(marketingExperimentalLabel, { repoRoot }).ok, false, 'marketing copy cannot impersonate a visible point-of-use experimental label');

  const nonAncestor = inspectClaimsAuthority({ repoRoot, isAncestor: () => false, skipSurfaceLock: true });
  A.eq(nonAncestor.planning.ok, false, 'a manifest source outside candidate ancestry is rejected');
  A.ok(nonAncestor.planning.reasons.some(reason => /not an ancestor/.test(reason)), 'ancestry rejection is explicit');

  const injectedMismatch = inspectClaimsAuthority({
    repoRoot,
    candidateCommit: 'f'.repeat(40)
  });
  A.eq(injectedMismatch.planning.ok, false, 'an injected candidate that cannot resolve exactly is rejected');
  A.ok(injectedMismatch.planning.reasons.some(reason => /injected candidate mismatch/.test(reason)), 'injected candidate rejection is explicit');

  const terminalRefuted = clone(ledger);
  for (const claim of terminalRefuted.claims) {
    claim.verdict = 'SHIPPED';
    claim.disposition = 'PROVEN';
    claim.liveProof = claim.liveProofRequired ? 'PROVEN' : 'NOT_REQUIRED';
  }
  for (const verdict of terminalRefuted.waveVerdicts) {
    verdict.verdict = 'SHIPPED';
    verdict.disposition = 'PROVEN';
  }
  terminalRefuted.claims[0].verdict = 'REFUTED';
  const refutedInspection = inspectClaimsAuthority({
    repoRoot,
    candidateCommit: lockedCommit,
    ledger: terminalRefuted,
    testOnlyLedgerOverride: TEST_ONLY_LEDGER_OVERRIDE
  });
  A.eq(refutedInspection.planning.ok, true, 'a truthful refuted verdict can remain planning-valid');
  A.eq(refutedInspection.terminal.ok, false, 'REFUTED/PROVEN can never satisfy terminal product authority');
  A.ok(refutedInspection.terminal.reasons.some(reason => /REFUTED/.test(reason)), 'REFUTED verdict is named in terminal blockers');

  const releaseTrain = fs.readFileSync(path.join(repoRoot, '.github', 'workflows', 'release-train.yml'), 'utf8');
  A.ok(/node scripts\/qa\/product-perfect\/claims\.mjs\b/.test(releaseTrain), 'release-train.yml enforces the strict release-surface claims lock at tag time');

  const noRefs = clone(ledger);
  noRefs.claims[0].refsChecked = ['trunk@' + 'a'.repeat(40)];
  A.eq(validateClaimsLedger(noRefs, { repoRoot }).ok, false, 'claims must record trunk, branch, and worktree searches');

  A.eq(ledger.doNotRebuild.length, 5, 'all five locked do-not-rebuild exceptions are present');
  A.eq(new Set(ledger.doNotRebuild.map(row => row.id)).size, 5, 'do-not-rebuild exception IDs are unique');
  A.ok(ledger.waveVerdicts.length >= 15, 'W2-W6 grep-verdict matrix is present');

  A.report('qa-product-perfect-claims.test');
})().catch(error => {
  console.error(error && error.stack || error);
  process.exit(1);
});
