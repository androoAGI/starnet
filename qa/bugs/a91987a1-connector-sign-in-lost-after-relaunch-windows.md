---
fingerprint: a91987a1
slug: connector-sign-in-lost-after-relaunch-windows
title: A connector sign-in is lost after relaunching the app (Higgsfield, Windows)
surface: channels
severity: P2
status: open
found: 2026-11-30
lane: op10-register
fix:
origin: customer
report: Customer email in the 2026-11-30 support intake (connector authorization lost after relaunch); sanitized, no mailbox link kept here
affected: Windows; build not recorded in the intake plan. found is the intake date; the mail's own date is not recorded in the intake plan
family: connector-signin
installer: unverified
recovery: unconfirmed
---

# A connector sign-in is lost after relaunching the app (Higgsfield, Windows)

## Symptom

The customer authorizes a media connector. After the app is relaunched the connector is signed out again.

## Repro

Not reproduced. Token renewal for remote connectors is covered by test/mcp.oauth.test.js.

## Evidence

The 0.15.5 intake fix plan (11-30) lists two hypotheses (the vendor issues no refresh token; the credential vault was busy or locked at launch) and asks for the "oauth refresh failed" log line.

## Verdict

Open, no code change. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


