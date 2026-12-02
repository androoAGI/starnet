---
fingerprint: 0f544d0b
slug: comms-transcript-snaps-when-a-run-ends
title: The COMMS transcript snaps away from where the reader left it when a run ends
surface: world
severity: P2
status: fixed
found: 2026-11-15
lane: op10-register
fix: 5309ef46a
origin: customer
report: Customer email of 2026-11-15 in the 11-30 support intake, and the owner's own report of 2026-11-28 in a work session; sanitized
affected: v0.15.0 and v0.15.4 (customer); the owner's station on 2026-11-28
family: frontend-state-ordering
installer: unverified
recovery: unconfirmed
---

# The COMMS transcript snaps away from where the reader left it when a run ends

## Symptom

The chat with an agent does not stay where the reader put it. Each time a run ends it snaps to slightly above the chosen spot.

## Repro

1. Read a reply at the bottom of COMMS while a run finishes.
2. Before the fix: the live card, tool rails and footer fold at run end, the transcript gets shorter, and every row on screen slides (measured by the fix lane: 102 px a run at 1440x900, text size 90).
Pinned in test/steady-view.test.js.

## Evidence

The fix commit quotes the owner's report of 11-28 and notes the same report came in on 11-15; it records the 102 px measurement on trunk's chat code.

## Verdict

Source fixed for the run-end snap in a direct chat. Source change 5309ef46a is an ancestor of the public v0.15.5 tag (first tag containing it: v0.15.5). One resolver lets a shrink land only where the reader cannot see it. The 11-30 hand-off notes that a group chat, and other changes above the reader mid-run, can still move the view; those are not covered. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit, probe on trunk): 102 px of slide at every run end for a reader at the bottom, and 26 px more at the next send. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/steady-view.test.js (145 assertions) and test/comms-convo.test.js (33) exited 0 with no FAIL line. The node gate does not render the page.

## Sibling coverage

{
  "adapters": [
    {
      "target": "providers",
      "state": "not-applicable",
      "reason": "The fold happens in the page for every provider."
    }
  ],
  "entrypoints": [
    {
      "target": "run end in a direct chat",
      "state": "covered",
      "test": "test/steady-view.test.js",
      "scenario": "a shrink lands only above or below the view, otherwise it waits",
      "gate": "fast"
    },
    {
      "target": "group chat",
      "state": "blocked",
      "reason": "The hand-off says a group chat can still move the view; no test covers it."
    }
  ],
  "displays": [
    {
      "target": "a real browser at the owner's settings",
      "state": "blocked",
      "reason": "Frontend view code is not rendered by the node gate; this lane did not look for a browser receipt of this fix."
    },
    {
      "target": "installed build on the desktop",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "the next send after a run",
      "state": "covered",
      "test": "test/comms-convo.test.js",
      "scenario": "the conversation settles for the next turn without sliding the reader",
      "gate": "fast"
    }
  ]
}
