---
fingerprint: a4abda91
slug: lead-made-routine-never-starts-the-workflow
title: A routine the lead creates for a floor workflow runs one agent alone and never starts the workflow
surface: autonomy
severity: P1
status: fixed
found: 2026-11-30
lane: agent/sched-line-1130
fix: a164fd8c1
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
By design a scheduled fire holds no lead tools and only a routine saved from the line's Workflow panel walks the line; the defect is that neither the lead nor the run was told. Pinned in test/solo-routine.test.js and test/solo-routine.http.test.js.

## Evidence

The ops board (BOARD.md, read 2026-12-02) and the scheduling lane's notes, which record the two design facts above.

## Verdict

Source fixed for what the fix lane found wrong: what the two models were told. Source change a164fd8c1 is on local trunk feat/harness-backend only (merge 1d015b629; trunk read at 022053340 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. Both design facts stay (a scheduled run is never a lead; a routine saved without its line runs one agent). routine.create now says a routine is one agent running alone and names the line's own start, its answer names the station's workflow lines, and a lone routine's run is told it cannot hand work on or start a line, with the step that works. The digest says plainly what is not proven: what a real model does with the new wording. So whether a lead asked in COMMS now schedules the workflow correctly has not been shown. The qa/STATUS.md digest of 2026-12-02 says the two merges were NOT gated in full before landing, on the owner's "Land now": targeted steps were green on the merged tree, and the merged-tree fast and http gate was queued and still owed. When this record was first written, against trunk 7c6f9dfb0 earlier the same day, the change was still on its branch. Not verified: any installed build, the reporter's station, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit and the report): the lead made routines whose prompts said to start the workflow and hand work on; every fire came back green and nothing was published, and neither the lead nor the run was told why. After: run by the register lane on 2026-12-02 on trunk 022053340, test/solo-routine.test.js (127 assertions) exited 0 with no FAIL line. test/solo-routine.http.test.js is registered in the http gate and was not run by this lane.

## Sibling coverage

{
  "adapters": [
    {
      "target": "the lead that creates a routine",
      "state": "covered",
      "test": "test/solo-routine.test.js",
      "scenario": "the one wording, the capability note, the search answer and the withheld reply for the four lead tools",
      "gate": "fast"
    },
    {
      "target": "a real lead model asked in COMMS to schedule a workflow",
      "state": "blocked",
      "reason": "No run with a real model is recorded; the digest lists what a real model does with the new wording as not proven."
    }
  ],
  "entrypoints": [
    {
      "target": "routine.create and a lone routine's fire on a real sidecar",
      "state": "covered",
      "test": "test/solo-routine.http.test.js",
      "scenario": "the description on the wire, the answer naming the lines, and the run told it runs alone, through the chain the reporter ran",
      "gate": "http"
    }
  ],
  "displays": [
    {
      "target": "installed build on the reported platform (unknown)",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "a routine saved for the line from the Workflow panel",
      "state": "blocked",
      "reason": "This lane did not confirm these tests save a line routine from the panel and watch it walk the line."
    }
  ]
}
