---
fingerprint: 2c5604c3
slug: denied-approval-ends-run-as-failed
title: Denying an approval ends the run as "failed", the same as a real error
surface: sessions
severity: P2
status: fixed
found: 2026-10-17
lane: op10-register
fix: b57a2d09e
origin: customer
report: https://github.com/androoAGI/starnet-releases/issues/9
affected: v0.13.5; platform not given
family: run-lifecycle
installer: unverified
recovery: unconfirmed
---

# Denying an approval ends the run as "failed", the same as a real error

## Symptom

An agent asks for approval and the user presses Deny. The run is marked failed, exactly like a real error, so run history shows false failures.

## Repro

1. Let an agent ask to write a file or run a command.
2. Press Deny.
3. Before the fix: the call's chip and the run history read failed in red.
Pinned in test/comms-render-seams.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet-releases/issues/9 (2026-10-17). Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Source fixed for the display. Source change b57a2d09e is an ancestor of the public v0.15.5 tag (first tag containing it: v0.14.0). A call whose approval was denied reads "denied" on its chip and in the run's history, never the red failed of a real error. A follow-up, 60011b06a (in tag v0.14.2 and later), keeps a run that failed for its own reasons AND had an approval refused as failed, with denied as a modifier. The issue was never answered. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the issue): a denied approval drew the same red failed as an error. After: Run by the register lane on 2026-12-02 on trunk e856bc2dd: test/comms-render-seams.test.js (397 assertions) exited 0 with no FAIL line.

## Sibling coverage

{
  "adapters": [
    {
      "target": "providers",
      "state": "not-applicable",
      "reason": "The denial is a station decision; it does not depend on the provider."
    }
  ],
  "entrypoints": [
    {
      "target": "a denied call in COMMS",
      "state": "covered",
      "test": "test/comms-render-seams.test.js",
      "scenario": "a denied call draws its own chip class, apart from an error",
      "gate": "fast"
    },
    {
      "target": "RUN HISTORY and channel replies",
      "state": "blocked",
      "reason": "This lane did not confirm which test reads a denied run in the history list or on a channel."
    }
  ],
  "displays": [
    {
      "target": "the chip in a rendered app",
      "state": "blocked",
      "reason": "The page was not rendered by this lane."
    },
    {
      "target": "installed build on the reported platform (unknown)",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "a run that failed and was also denied",
      "state": "covered",
      "test": "test/learning-eligibility.matrix.test.js",
      "scenario": "denied rides as a modifier; a failed run stays failed",
      "gate": "fast"
    }
  ]
}
