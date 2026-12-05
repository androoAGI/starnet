---
fingerprint: 38d62089
slug: delegated-handoff-does-not-deliver-files
title: A delegated hand-off does not deliver the files the next agent needs
surface: autonomy
severity: P2
status: fixed
found: 2026-11-13
lane: agent/talk-wins-1130
fix: 41ad12ba3
origin: customer
report: https://github.com/androoAGI/starnet/issues/189 (item B7) and https://github.com/androoAGI/starnet/issues/185 (the same gap, filed as a feature request)
affected: Windows, v0.13.x to v0.15.0 (the reporter's range); multi-agent workflow with image files
family: crew-handoff
installer: unverified
recovery: unconfirmed
---

# A delegated hand-off does not deliver the files the next agent needs

## Symptom

Work a worker finished lands in its private workspace and the next stage cannot read it. Hand-offs reported unavailable manifests and missing assets; a text hand-off or SEND TO did not prove the recipient could read the files.

## Repro

Measured by the fix lane on v0.15.5 with a real sidecar: a lead or worker with no workspace folder of its own could not read any handed file; a worker dispatched later and told the exact path was refused ("inside another agent workspace"); the lead's next message was refused too because the grant died with the run.
Pinned in test/handoff-delivery.test.js and test/crew-handoff.e2e.test.js.

## Evidence

Public issues https://github.com/androoAGI/starnet/issues/189 (2026-11-15, item B7) and https://github.com/androoAGI/starnet/issues/185 (2026-11-13). The fix commit lists the four refusals it measured on the public tag.

## Verdict

Source fixed. Source change 41ad12ba3 is on local trunk feat/harness-backend only (merge 58eaf28f4; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. A handed file is copied into the recipient's own hand-off folder and proven by its hash; two later commits of the same merge extend it (773a2e3d9, f166c5770 for a file from outside every workspace). The qa/STATUS.md digest of 2026-12-01 records fast 1926/1926 and http 417/418 on the stack, the one red being a test-harness fault fixed in the merged tip. The other items of the multi-part issue are not covered by this record. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit, measured on v0.15.5): the four refusals listed under Repro. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/handoff-delivery.test.js (34 assertions) and test/artifacts-produced.test.js exited 0 with no FAIL line. test/crew-handoff.e2e.test.js is registered in the http gate and was not run by this lane.

## Sibling coverage

{
  "adapters": [
    {
      "target": "files inside another agent's workspace",
      "state": "covered",
      "test": "test/handoff-delivery.test.js",
      "scenario": "every handed file is delivered as the recipient's own copy and proven",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "team dispatch through a real sidecar",
      "state": "covered",
      "test": "test/crew-handoff.e2e.test.js",
      "scenario": "a lead handing work across its crew; the next stage reads the file",
      "gate": "http"
    },
    {
      "target": "conveyor line stages",
      "state": "blocked",
      "reason": "This lane did not confirm a line-stage hand-off is driven by these tests."
    }
  ],
  "displays": [
    {
      "target": "installed build on Windows",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "a hand-off read after a station restart",
      "state": "blocked",
      "reason": "This lane did not confirm a test restarts the station between hand-off and read."
    }
  ]
}
