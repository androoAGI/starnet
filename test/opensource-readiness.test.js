#!/usr/bin/env node
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(ROOT, p), 'utf8');
const json = p => JSON.parse(read(p));

const pkg = json('package.json');
const lock = json('package-lock.json');
const tauri = json('src-tauri/tauri.conf.json');

assert.equal(pkg.version, tauri.version, 'package.json and desktop version must agree');
assert.equal(lock.version, pkg.version, 'package-lock top-level version must agree');
assert.equal(lock.packages[''].version, pkg.version, 'package-lock root package version must agree');
assert.equal(pkg.license, 'MIT');
assert.equal(pkg.private, true, 'prevent accidental npm publication; GitHub visibility is independent');
assert.match(pkg.repository.url, /github\.com\/androoAGI\/starnet(?:\.git)?$/,
  'repository URL must point at the renamed public source repo (starnet)');

for (const required of [
  'LICENSE', 'README.md', 'CONTRIBUTING.md', 'CODE_OF_CONDUCT.md', 'SECURITY.md',
  '.gitleaksignore', '.github/PULL_REQUEST_TEMPLATE.md',
  '.github/ISSUE_TEMPLATE/bug_report.yml', '.github/ISSUE_TEMPLATE/feature_request.yml',
  '.github/workflows/secret-history.yml'
]) assert.ok(fs.existsSync(path.join(ROOT, required)), required + ' must exist');

const ignore = read('.gitleaksignore').split(/\r?\n/).filter(line => /^[0-9a-f]{40}:/.test(line));
// 25 pre-publication fingerprints + two reviewed loopback mock-provider fixtures
// + the 2026-09-11 Git commit hash in verification evidence (not a credential)
// + eleven reviewed 0.12.0 mock-provider and generated-art fingerprints
// + two SHA-256 digests in 0.12.4/0919 release evidence (reviewed 2026-09-26)
// + five secret-shaped synthetic test fixtures and the allowlist comment that first quoted one (reviewed 2026-09-27).
// Bump ONLY with a reviewed .gitleaksignore entry.
// +1 reviewed 2026-12-18. Two environment aliases share one loopback workflow fixture on the same line.
// +3 reviewed 2026-12-26 (v0.17.0 push): two computed idempotency keys in a delivery fixture and one plain-words mock-provider key.
assert.equal(ignore.length, 144, 'the reviewed historical baseline is finite and exact');   // +5 reviewed 2026-10-03 (v0.13.0 push: RFC test vectors + a redaction fixture) · +7 reviewed 2026-10-09 (v0.13.2 push: patterned fake OpenRouter keys in key-handling tests + a settings-path comment) · +10 reviewed 2026-10-16 (v0.13.5 push: synthetic OpenRouter-shaped fixtures in tests and QA probes) · +8 reviewed 2026-10-22 (v0.14.0 push: a sample JWT, stub private-key blocks and patterned fake keys in tests) · +5 reviewed 2026-10-23 (v0.14.0 night fixes: the placeholder key 'sk-or-v1-fixture' against mock .test hosts) · +7 reviewed 2026-10-26 (v0.14.1 push: pasted-key fixtures in the keys.save and group-session tests, and the redaction test's sample RSA block) · +1 reviewed 2026-10-29 (v0.14.2 release branch: the run-paths browser.upload test's synthetic OpenSSH fixture, browser-upload.test.js:270, 112644ce6)   // +40 reviewed 2026-11-06 (the 0.15.0 candidate: synthetic fixtures and file digests) · +6 reviewed 2026-11-17 (v0.15.2 release branch: the placeholder key 'sk-or-v1-…-fixture' three tests hand a loopback mock provider) · +4 reviewed 2026-12-05 (Operation 1.0 candidate pin: loopback mock placeholder in correction-cue.http dc5994def and sequential character-validation test vectors in 135d5ffbd)
assert.equal(new Set(ignore).size, ignore.length, 'baseline fingerprints must be unique');

const workflow = read('.github/workflows/secret-history.yml');
assert.match(workflow, /fetch-depth:\s*0/, 'history scan must fetch all commits');
assert.match(workflow, /gitleaks git \. --no-banner --redact/);
assert.match(workflow, /551f6fc83ea457d62a0d98237cbad105af8d557003051f41f3e7ca7b3f2470eb/,
  'downloaded scanner archive must be checksum-pinned');

const operatorSurface = [
  read('scripts/release-cut.mjs'),
  read('docs/RELEASE_RUNBOOK.md'),
  read('docs/STARNET_UPDATES.md')
].join('\n');
assert.doesNotMatch(operatorSurface, /source repo stays private|Source repo \(private\)/,
  'release instructions must not contradict the public-source launch');
assert.match(operatorSurface, /Public source repo:/,
  'the release runbook must identify the source repository as public');

console.log('opensource-readiness.test: OK');
