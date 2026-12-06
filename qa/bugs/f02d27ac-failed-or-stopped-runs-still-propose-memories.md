---
fingerprint: f02d27ac
slug: failed-or-stopped-runs-still-propose-memories
title: Failed or stopped runs still propose memories, mixed in with normal ones
surface: sessions
severity: P2
status: fixed
found: 2026-10-17
lane: op10-register
fix: 14ee60dd4
origin: customer
report: https://github.com/androoAGI/starnet-releases/issues/7
affected: v0.13.5; platform not given
family: learning-eligibility
installer: unverified
recovery: unconfirmed
---

# Failed or stopped runs still propose memories, mixed in with normal ones

## Symptom

A run that fails, or is stopped with the stop button, still creates memory proposals. They appear under MEMORY > Awaiting decision mixed with normal ones, and each has to be discarded by hand.

## Repro

1. Start a run and let it fail, or stop it.
2. Open MEMORY > Awaiting decision.
3. Before the fix: proposals from that run are listed unmarked.
Pinned in test/learning-eligibility.matrix.test.js and test/reflect.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet-releases/issues/7 (2026-10-17). Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Source fixed. Source change 14ee60dd4 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.14.2). A proposal carries how its run ended and the list marks one a failed run raised. An earlier change, a83b6e854 (in tag v0.14.0 and later), makes a run whose approval was denied, and a stopped run, propose nothing. Failed runs keep proposing on purpose (their failure-review lessons), now marked: that is one of the two outcomes the reporter asked for. The issue was never answered. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the issue): proposals from failed and stopped runs sat unmarked among normal ones. After: Run by the register lane on 2026-12-02 on trunk e856bc2dd: test/learning-eligibility.matrix.test.js (182 assertions) and test/reflect.test.js (125) exited 0 with no FAIL line.

## Sibling coverage

{
  "adapters": [
    {
      "target": "every learning pass",
      "state": "covered",
      "test": "test/learning-eligibility.matrix.test.js",
      "scenario": "one rule decides which runs may teach the station, read by every pass",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "a denied or stopped run on a real sidecar",
      "state": "covered",
      "test": "test/e2e.run-truth-1017.test.js",
      "scenario": "a run whose approval was denied proposes no memories",
      "gate": "http"
    }
  ],
  "displays": [
    {
      "target": "MEMORY > Awaiting decision in a rendered app",
      "state": "blocked",
      "reason": "The page was not rendered by this lane; the mark on a failed run's proposal is asserted in data, not on screen."
    },
    {
      "target": "installed build on the reported platform (unknown)",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "proposals already saved by an older build",
      "state": "blocked",
      "reason": "This lane did not confirm what happens to unmarked proposals a pre-fix build left behind."
    }
  ]
}
