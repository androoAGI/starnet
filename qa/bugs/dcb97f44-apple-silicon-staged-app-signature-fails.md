---
fingerprint: dcb97f44
slug: apple-silicon-staged-app-signature-fails
title: Apple Silicon v0.15.0: a staged app copy fails signature verification and the DMG will not mount read-only
surface: release
severity: P2
status: open
found: 2026-11-20
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/198 (one emailed copy in the 11-30 intake)
affected: v0.15.0 aarch64 DMG; macOS Apple Silicon; the reporter still runs v0.14.2 and did not install
family: release-dmg-trust
installer: unverified
recovery: unconfirmed
---

# Apple Silicon v0.15.0: a staged app copy fails signature verification and the DMG will not mount read-only

## Symptom

The reporter checked the official v0.15.0 Apple Silicon DMG before upgrading. The download hash matched and the image verified, but a staged copy of the app failed strict code-signature verification ("invalid signature (code or signature have been modified)"), the authority read as unavailable, the Gatekeeper assessment returned an internal error, and a read-only mount of the DMG failed with "Device not configured".

## Repro

1. Download the v0.15.0 aarch64 DMG on an Apple Silicon Mac.
2. Verify the image, then verify a staged copy of the app with codesign and spctl.
3. Reported result: the failures above.
Not reproduced: no check of the official artifact on an Apple Silicon Mac has been recorded. The Mac installed-acceptance script in the repo, scripts/verify-macos-intel-installed.sh, covers an Intel launch; it does not verify a staged copy on Apple Silicon.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/198 (2026-11-20). The reporter states the observations came from earlier checks and were not retested that day, and that they do not prove the release artifact is defective.

## Verdict

Open. Undetermined between the release artifact, the staged copy and the local environment, as the reporter says. The 11-30 intake asks for the DMG, the app on the mounted image and the staged copy to be checked separately on Apple Silicon with normal protections on; no such check exists in the receipts. An Intel sibling report is record 776f2cee. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


