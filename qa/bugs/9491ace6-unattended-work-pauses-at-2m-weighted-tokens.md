---
fingerprint: 9491ace6
slug: unattended-work-pauses-at-2m-weighted-tokens
title: Unattended work pauses at "2M weighted tokens" while the plan shows 12% used, with no way to change the limit
surface: providers
severity: P2
status: claimed
found: 2026-11-30
lane: agent/unattended-rail-1130
fix:
origin: customer
report: Community report of 2026-11-30, named on the ops board; sanitized
affected: Build and platform not recorded on the board; subscription-backed runs
family: work-and-spend-truth
installer: unverified
recovery: unconfirmed
---

# Unattended work pauses at "2M weighted tokens" while the plan shows 12% used, with no way to change the limit

## Symptom

Unattended work stopped with a message about 2M weighted tokens while the user's plan showed 12% used. Nothing in the app let them see or change that limit.

## Repro

1. Run unattended work on a subscription route until the station's own unattended token rail is reached.
2. Reported result: work pauses although the provider plan is mostly unused.
Not reproduced by this lane. The rail is the station's own limit on unattended work, in sidecar/unattended-admission.js; the fix and its tests live on the branch.

## Evidence

The ops board (BOARD.md, read 2026-12-02).

## Verdict

Claimed, built, not merged. The change is on branch agent/unattended-rail-1130 @ c6c7f3a64 (read 2026-12-02): the unattended token rail and window reserve become rows in SETTINGS > APP & BACKUP > Runtime limits, applied live. The board records a merge go for local trunk only and a re-gate queued; it is not on local trunk at 7c6f9dfb0 and not in any release. No fix commit is recorded here until it lands. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


