---
fingerprint: 7e6a768e
slug: widget-refresh-run-lacks-widget-set-and-loops
title: A new widget's refresh asks for widget.set, which the run does not have, and loops until stopped
surface: world
severity: P2
status: fixed
found: 2026-10-17
lane: op10-register
fix: 5a738e145
origin: customer
report: https://github.com/androoAGI/starnet-releases/issues/6
affected: v0.13.5; platform not given
family: widget-feed
installer: unverified
recovery: unconfirmed
---

# A new widget's refresh asks for widget.set, which the run does not have, and loops until stopped

## Symptom

Creating a widget from Connected apps and pressing Create & fetch sends a run to the agent open in COMMS. Its prompt says to publish with widget.set, but that tool is not among the agent's tools. The agent searches for it for 22 turns until stopped and the widget stays empty.

## Repro

1. Top bar + > Connected apps > StarNet > Choose; name a number widget; Create & fetch.
2. Before the fix: the run has no widget.set and loops.
Pinned in test/widgetfeed.test.js and test/e2e.run-truth-1017.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet-releases/issues/6 (2026-10-17). Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Source fixed. Source change 5a738e145 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.14.0). A configured widget's own refresh conversation and its scheduled routine hold widget.get and widget.set, so Create & fetch publishes the reading. The issue was never answered. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the issue): the refresh run was told to call a tool it did not hold and looped. After: Run by the register lane on 2026-12-02 on trunk e856bc2dd: test/widgetfeed.test.js (89 assertions) exited 0 with no FAIL line. test/e2e.run-truth-1017.test.js is registered in the http gate and was not run by this lane.

## Sibling coverage

{
  "adapters": [
    {
      "target": "the widget's own refresh conversation",
      "state": "covered",
      "test": "test/widgetfeed.test.js",
      "scenario": "the host grants widget.get and widget.set to the run whose purpose is a configured widget",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "Create & fetch on a real sidecar",
      "state": "covered",
      "test": "test/e2e.run-truth-1017.test.js",
      "scenario": "the refresh run publishes instead of hunting for a tool it never had",
      "gate": "http"
    },
    {
      "target": "the widget's scheduled routine",
      "state": "blocked",
      "reason": "The fix commit names the routine; this lane did not confirm which test fires it."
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
      "target": "the widget after a station restart",
      "state": "blocked",
      "reason": "This lane did not confirm a test restarts the station and refreshes the widget again."
    }
  ]
}
