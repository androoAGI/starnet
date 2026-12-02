---
fingerprint: 3d2299b2
slug: github-workflow-write-403-marks-unreachable
title: Writing a workflow file through the GitHub connector returns 403, and three refusals mark GitHub unreachable
surface: channels
severity: P2
status: fixed
found: 2026-11-30
lane: agent/wave3-0155
fix: 7ff77fa24
origin: customer
report: Customer email in the 2026-11-30 support intake (GitHub sign-in reads but cannot write a workflow file); sanitized, no mailbox link kept here
affected: Build and platform not recorded in the intake plan. found is the intake date; the mail's own date is not recorded in the intake plan
family: connector-permission-truth
installer: unverified
recovery: unconfirmed
---

# Writing a workflow file through the GitHub connector returns 403, and three refusals mark GitHub unreachable

## Symptom

With GitHub signed in, reads work but writing a file under .github/workflows returns 403. After three such refusals the connector is shown as unreachable and every GitHub tool is dropped.

## Repro

1. Sign in to GitHub from the app (the grant has no workflow permission).
2. Have an agent write a file under .github/workflows three times.
3. Before the fix: 403 each time, then "connector unreachable".
Pinned in test/mcp.github-403-truth.test.js, test/e2e.github-workflow-403.test.js and test/github-workflow-scope.test.js.

## Evidence

The 0.15.5 intake fix plan (11-30) confirms from the code at v0.15.5 that the sign-in asked for repo and read:org only, and that a 403 counted toward the consecutive-failure net.

## Verdict

Source fixed. Source change 7ff77fa24 is on local trunk feat/harness-backend only (merge 07e7d618c; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. A 403 is a permission answer and no longer counts toward unreachable; a refused workflow write says why. A second change, 09e294cef (merge 7757f995d, on the owner's ruling of 11-30), makes new GitHub sign-ins ask for the workflow permission; a grant saved before keeps working and its note names RE-SIGN-IN. The candidate that carried it, agent/wave3-0155 @ 4ab775bef, passed fast 1947/1947 and http 433/433 per the qa/STATUS.md digest of 2026-12-02; the merged-tree gate was queued, not finished, when this record was written. Not run against the real service. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit): three refused workflow writes marked GitHub unreachable and dropped every tool. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/mcp.github-403-truth.test.js (35 assertions) and test/github-workflow-scope.test.js exited 0 with no FAIL line. test/e2e.github-workflow-403.test.js is registered in the http gate and was not run by this lane.

## Sibling coverage

{
  "adapters": [
    {
      "target": "GitHub connector failure counting",
      "state": "covered",
      "test": "test/mcp.github-403-truth.test.js",
      "scenario": "a 403 does not count toward unreachable; server errors and network failures still do",
      "gate": "fast"
    },
    {
      "target": "the real GitHub service",
      "state": "blocked",
      "reason": "No live account was used; the tests use a preloaded fake."
    }
  ],
  "entrypoints": [
    {
      "target": "a workflow write through a real sidecar",
      "state": "covered",
      "test": "test/e2e.github-workflow-403.test.js",
      "scenario": "the refused write carries the note and the connector stays reachable",
      "gate": "http"
    },
    {
      "target": "device sign-in request",
      "state": "covered",
      "test": "test/github-workflow-scope.test.js",
      "scenario": "a new sign-in asks for workflow; an old grant is kept and its note names RE-SIGN-IN",
      "gate": "fast"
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
      "target": "a stored grant across restart",
      "state": "covered",
      "test": "test/github-device.http.test.js",
      "scenario": "a stored grant without workflow survives a restart unchanged",
      "gate": "http"
    }
  ]
}
