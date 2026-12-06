---
fingerprint: b7cc6b3c
slug: bitdefender-blocks-official-windows-installer
title: Bitdefender interrupts the official Windows installer and a retry fails writing the executable
surface: release
severity: P2
status: open
found: 2026-11-30
lane: op10-register
fix:
origin: customer
report: Customer email in the 2026-11-30 support intake (antivirus blocks the Windows installer); sanitized, no mailbox link kept here
affected: v0.15.4 Windows installer; Bitdefender Advanced Threat Defense. found is the intake date; the mail's own date is not recorded in the intake plan
family: packaged-backend-integrity
installer: unverified
recovery: unconfirmed
---

# Bitdefender interrupts the official Windows installer and a retry fails writing the executable

## Symptom

Bitdefender's Advanced Threat Defense interrupted the official v0.15.4 Windows installer. A retry then failed while writing the executable. The reporter's SHA-256 matched the published asset and they saw a valid signer.

## Repro

Not reproduced: no install with that antivirus component enabled is recorded. The clean-install proof script is scripts/t0-clean-install.mjs; it runs without third-party antivirus.

## Evidence

The 11-30 support intake: the reporter supplied the hash and the detection stage. No vendor verdict and no artifact submission is recorded.

## Verdict

Open, no code change. The intake procedure: verify the hash against the official artifact, run a clean install and an upgrade with the component enabled, submit the exact artifact to the vendor, and confirm a blocked attempt leaves the earlier install usable. None of those steps has a receipt. An older antivirus report is record 794844b9. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage

## Earlier report

An earlier public report, https://github.com/androoAGI/starnet-releases/issues/3 (2026-10-13), says only that an antivirus called the download a trojan. It names no vendor, build or artifact. It is kept on this record as the same symptom (an antivirus flags the installer), not as evidence about Bitdefender or about any one artifact.
