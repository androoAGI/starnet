---
fingerprint: de844ec1
slug: comms-branch-blocked-by-history-unavailable
title: COMMS /branch is blocked: "Conversation history could not be restored" on a build with the upgrade fix
surface: sessions
severity: P2
status: open
found: 2026-11-27
lane: op10-register
fix:
origin: customer
report: Customer email in the 2026-11-30 support intake (COMMS /branch blocked by history restoration, 2026-11-27); sanitized, no mailbox link kept here
affected: Windows; diagnostics name a locally modified 0.15.3 build
family: history-restore
installer: unverified
recovery: unconfirmed
---

# COMMS /branch is blocked: "Conversation history could not be restored" on a build with the upgrade fix

## Symptom

Using /branch in COMMS, the customer gets repeated history-unavailable events and the send is held. The build already contains the earlier fix for the same sentence after the 0.15.0 upgrade.

## Repro

Not reproduced: the intake plan found no path to this on an official build. The one path it could construct in the code is a copied row that has a row id but names no stream, in frontend/app/chat.js. That path is pinned in test/branch-stream-stamp.test.js.

## Evidence

The 11-30 support intake: the diagnostics identify a dirty 0.15.3 build, repeated history-unavailable events and a held send. Raw diagnostics are not copied here.

## Verdict

Open. Source change fe5986eab is on local trunk feat/harness-backend only (merge 56a2810c2; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. It is a defensive change: /branch stamps the source session's id on a copied row that names no stream. It closes the only path the plan could construct and is not shown to be what happened on the customer's modified build. The plan asks for a retest on an official build first. Related, source fixed: the 0.15.0 upgrade case has its own record. No cause is established for this report. Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/branch-stream-stamp.test.js exited 0 with no FAIL line. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


