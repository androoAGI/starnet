---
fingerprint: a4abda91
slug: lead-made-routine-never-starts-the-workflow
title: A routine the lead creates for a floor workflow runs one agent alone and never starts the workflow
surface: autonomy
severity: P1
status: claimed
found: 2026-11-30
lane: agent/sched-line-1130
fix:
origin: customer
report: Community report of 2026-11-30 ("scheduled routines not delivering clips"), named on the ops board; sanitized
affected: Build and platform not recorded on the board
family: unattended-capabilities
installer: unverified
recovery: unconfirmed
---

# A routine the lead creates for a floor workflow runs one agent alone and never starts the workflow

## Symptom

A user asked the Commander in COMMS to put a floor workflow on a schedule. The lead created routines for it; at each fire the run could not start the workflow or delegate, so the scheduled clips were never produced.

## Repro

1. Ask the lead in COMMS to schedule an existing floor workflow.
2. The lead calls routine.create.
3. Each fire runs one agent with no workflow-start or delegation tools.
By design a scheduled fire holds no lead tools and only a routine saved from the line's Workflow panel walks the line; the defect is that neither the lead nor the run was told. The scheduler is sidecar/cron-driver.js; the fix and its tests live on the branch.

## Evidence

The ops board (BOARD.md, read 2026-12-02) and the scheduling lane's notes, which record the two design facts above.

## Verdict

Claimed, built, not merged. The fix is on branch agent/sched-line-1130 @ c86fe3606 (read 2026-12-02): a routine says it runs one agent alone, to the lead that makes it and to the run it fires, and names the real button that saves a routine for the line. It is not on local trunk and not in any release. The scheduling lane's notes record one full fast run on an earlier tip with a single load-flake step and no full http run. No fix commit is recorded here until it lands. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


