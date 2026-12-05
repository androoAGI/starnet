---
fingerprint: b6c5a99c
slug: custom-provider-503-on-windows-works-on-mac
title: A custom provider answers 503 on two Windows PCs while the same setup works on a Mac
surface: providers
severity: P2
status: open
found: 2026-11-30
lane: op10-register
fix:
origin: customer
report: Customer emails in the 2026-11-30 support intake (custom provider 503 on Windows; a local compatible endpoint that cannot be added again); sanitized, no mailbox link kept here
affected: Windows, two PCs; builds not recorded in the intake plan. found is the intake date; the mail's own date is not recorded in the intake plan
family: execution-configuration
installer: unverified
recovery: unconfirmed
---

# A custom provider answers 503 on two Windows PCs while the same setup works on a Mac

## Symptom

Runs through a custom provider answer HTTP 503 on two Windows PCs; the customer says the same provider works from a Mac. A related report: a local compatible endpoint cannot be added again after being removed.

## Repro

Not reproduced. The custom base URL handling is covered by test/custom-provider-model-id.test.js.

## Evidence

The 0.15.5 intake fix plan (11-30): no cause found in the code; a leading hypothesis about how the local host name resolves on Windows; it asks for requests against the name and the numeric address, the listening sockets, and the v0.15.5 log line that says where the base URL came from.

## Verdict

Open, no code change. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


