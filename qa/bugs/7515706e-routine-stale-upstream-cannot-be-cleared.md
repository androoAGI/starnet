---
fingerprint: 7515706e
slug: routine-stale-upstream-cannot-be-cleared
title: A routine that reads from a deleted routine cannot be edited, and its replacement is refused
surface: autonomy
severity: P2
status: fixed
found: 2026-11-30
lane: agent/wave3-0155
fix: 122f415ee
origin: customer
report: Customer email in the 2026-11-30 support intake (a routine's stale upstream dependency cannot be cleared); sanitized, no mailbox link kept here
affected: Build and platform not recorded in the intake plan. found is the intake date; the mail's own date is not recorded in the intake plan
family: routine-dependencies
installer: unverified
recovery: unconfirmed
---

# A routine that reads from a deleted routine cannot be edited, and its replacement is refused

## Symptom

A routine still lists another routine as its upstream after that routine was deleted. Editing the routine fails, there is no field to clear the upstream, and creating a replacement under the old name is refused as already declined.

## Repro

1. Routine B reads results from routine A. Delete A.
2. Edit B: before the fix the save answers 400 because every upstream is re-checked, and the EDIT form has no upstream field.
3. Create a new routine named A from the panel: refused as declined.
Pinned in test/routine-deps.http.test.js, test/routine-deps-edit.test.js and test/routine-grant-rebind.test.js.

## Evidence

The 0.15.5 intake fix plan (11-30) confirms all three from the code at v0.15.5.

## Verdict

Source fixed. Source change 122f415ee is on local trunk feat/harness-backend only (merge f81055c07; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. An edit checks only the upstreams it adds, the Commander's own create may reuse a name they once deleted, and a delete answers with the routines that still read from it; the companion commit 381fcea2e adds the upstream field to EDIT. Removing an upstream keeps a routine's unattended grants; adding one still drops them. The candidate that carried it, agent/wave3-0155 @ 4ab775bef, passed fast 1947/1947 and http 433/433 per the qa/STATUS.md digest of 2026-12-02; the merged-tree gate was queued, not finished, when this record was written. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the intake plan, code read at v0.15.5): one stale upstream made every edit answer 400 and the deleted name stayed declined for the Commander too. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/routine-grant-rebind.test.js (48 assertions) and test/routine-deps-edit.test.js (25) exited 0 with no FAIL line. test/routine-deps.http.test.js is registered in the http gate and was not run by this lane.

## Sibling coverage

{
  "adapters": [
    {
      "target": "agent-made and Commander-made routines",
      "state": "covered",
      "test": "test/routine-grant-rebind.test.js",
      "scenario": "removing or reordering upstreams keeps unattended grants; adding one drops them; the agent path keeps the declined refusal",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "routine update and create on a real sidecar",
      "state": "covered",
      "test": "test/routine-deps.http.test.js",
      "scenario": "a deleted upstream can be let go of and the delete lists dependents",
      "gate": "http"
    },
    {
      "target": "ROUTINES panel EDIT",
      "state": "covered",
      "test": "test/routine-deps-edit.test.js",
      "scenario": "the EDIT form reaches the upstream list and sends it only when changed",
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
      "target": "restart after the edit",
      "state": "covered",
      "test": "test/routine-deps.http.test.js",
      "scenario": "the edit survives a restart with its grant",
      "gate": "http"
    }
  ]
}
