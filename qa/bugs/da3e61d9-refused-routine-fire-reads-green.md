---
fingerprint: da3e61d9
slug: refused-routine-fire-reads-green
title: A routine fire whose actions were refused still reads as a green success
surface: autonomy
severity: P1
status: fixed
found: 2026-11-30
lane: agent/routine-refused-1130
fix: fc290573d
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
Pinned in test/routine-refused.test.js and test/routine-refused.http.test.js; the count is made in sidecar/cron-driver.js as the fire finishes.

## Evidence

The ops board (BOARD.md, read 2026-12-02) and the scheduling lane's notes: each fire "couldn't access the workflow-start or delegation tools" and read green.

## Verdict

Source fixed. Source change fc290573d is on local trunk feat/harness-backend only (merge 78de4db43; trunk read at 022053340 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. A fire that finished but had tool calls refused or withheld is no plain green ok: the routine's row says how many actions were not allowed and which tools, and the HUD toast and Run Now say the same sentence. The run's own status, the failure streak, the delivery and the next fire are unchanged, because the run itself finished. The qa/STATUS.md digest of 2026-12-02 says the two merges were NOT gated in full before landing, on the owner's "Land now": targeted steps were green on the merged tree, and the merged-tree fast and http gate was queued and still owed. When this record was first written, against trunk 7c6f9dfb0 earlier the same day, the change was still on its branch. Not verified: any installed build, the reporter's station, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit): a tool call a gate refused or withheld was only a tool error handed back to the model, so the fire settled ok, the ROUTINES row drew ok in green and the HUD said the routine completed. After: run by the register lane on 2026-12-02 on trunk 022053340, test/routine-refused.test.js (108 assertions) exited 0 with no FAIL line. test/routine-refused.http.test.js is registered in the http gate and was not run by this lane.

## Sibling coverage

{
  "adapters": [
    {
      "target": "the lead run's own refused or withheld calls",
      "state": "covered",
      "test": "test/routine-refused.test.js",
      "scenario": "which gate stamps count, the count on the scheduled fire and on Run Now, and the record that keeps them",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "Run Now on a real sidecar",
      "state": "covered",
      "test": "test/routine-refused.http.test.js",
      "scenario": "a routine whose write nobody could approve reads as not all allowed; a routine that only answers stays ok",
      "gate": "http"
    }
  ],
  "displays": [
    {
      "target": "ROUTINES row, HUD toast and phone row in a rendered app",
      "state": "blocked",
      "reason": "The page was not rendered by this lane; the fix commit states which readers show the new look."
    },
    {
      "target": "installed build on the reported platform (unknown)",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "the record after a station restart",
      "state": "blocked",
      "reason": "This lane did not confirm a test restarts the station and reads the kept count again."
    }
  ]
}
