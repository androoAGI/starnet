---
fingerprint: da3e61d9
slug: refused-routine-fire-reads-green
title: A routine fire whose actions were refused still reads as a green success
surface: autonomy
severity: P1
status: claimed
found: 2026-11-30
lane: agent/routine-refused-1130
fix:
origin: customer
report: Community report of 2026-11-30 ("scheduled routines not delivering clips"), named on the ops board; sanitized
affected: Build and platform not recorded on the board
family: truthful-ack
installer: unverified
recovery: unconfirmed
---

# A routine fire whose actions were refused still reads as a green success

## Symptom

Scheduled routines fired and showed as successful, but each fire had been refused the tools it needed and delivered nothing.

## Repro

1. Have the lead create a routine for work that needs workflow-start or delegation tools.
2. Let it fire.
3. Reported result: the fire says it could not access those tools and still reads green.
The routine result path is sidecar/cron-driver.js; the fix and its test live on the branch, not on trunk.

## Evidence

The ops board (BOARD.md, read 2026-12-02) and the scheduling lane's notes: each fire "couldn't access the workflow-start or delegation tools" and read green.

## Verdict

Claimed, built, not merged. The fix is on branch agent/routine-refused-1130 @ fc290573d (one commit on top of agent/sched-line-1130; read 2026-12-02): a fire that finished but was not allowed some of its actions is no plain green ok. It is not on local trunk and not in any release. The board says no full gate has run on the current tip. No fix commit is recorded here until it lands. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


