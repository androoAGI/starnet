---
fingerprint: a256b7b0
slug: msix-virtualized-station-invisible-to-native
title: A 0.13.5 station saved under an MSIX package folder is invisible to a normal Windows install
surface: release
severity: P1
status: fixed
found: 2026-11-30
lane: agent/wave3-0155
fix: ae43384b4
origin: customer
report: Customer email in the 2026-11-30 support intake (station missing after moving from a packaged to a normal install); sanitized, no mailbox link kept here
affected: Windows; a v0.13.5 station under an MSIX-virtualized folder, then a normal v0.15.3 install. found is the intake date; the mail's own date is not recorded in the intake plan
family: workspace-discovery
installer: unverified
recovery: unconfirmed
---

# A 0.13.5 station saved under an MSIX package folder is invisible to a normal Windows install

## Symptom

After installing the normal Windows build, the app starts as if there were no station. The customer's existing 0.13.5 station is still on disk under the packaged app's virtualized folder, but nothing in the app finds or offers it.

## Repro

1. A valid station saved under the package folder of an MSIX install.
2. Install the normal build for the same Windows user.
3. Before the fix: neither discovery list looks there, so onboarding starts over it.
Pinned in test/workspace-msix-recovery.test.js and test/workspace-msix-recovery.http.test.js.

## Evidence

The 0.15.5 intake fix plan (11-30) confirms from the code at v0.15.5 that neither the desktop shell's legacy list nor the sidecar's workspace candidates looks under the package folder.

## Verdict

Source fixed. Source change ae43384b4 is on local trunk feat/harness-backend only (merge 4b888af6d; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. Such a station is listed in the Recovery picker, explicit-only: it is never adopted automatically, recovery copies and verifies and never changes the original, and an empty normal install with such a station lands on the Recovery gate instead of onboarding over it. What does not carry over (the connector vault needs the same keychain key; folder grants and page preferences) is described in the fix plan, not proven on a real profile. The candidate that carried it, agent/wave3-0155 @ 4ab775bef, passed fast 1947/1947 and http 433/433 per the qa/STATUS.md digest of 2026-12-02; the merged-tree gate was queued, not finished, when this record was written. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the intake plan and the fix commit): neither discovery list looked under the package folder, so a native install never saw the station. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/workspace-msix-recovery.test.js (51 assertions) exited 0 with no FAIL line. test/workspace-msix-recovery.http.test.js is registered in the http gate and was not run by this lane.

## Sibling coverage

{
  "adapters": [
    {
      "target": "Windows package folder layouts",
      "state": "covered",
      "test": "test/workspace-msix-recovery.test.js",
      "scenario": "roots under the package folder that hold a valid save are listed, explicit-only",
      "gate": "fast"
    },
    {
      "target": "macOS and Linux",
      "state": "not-applicable",
      "reason": "MSIX packaging exists only on Windows."
    }
  ],
  "entrypoints": [
    {
      "target": "Recovery picker on a real host",
      "state": "covered",
      "test": "test/workspace-msix-recovery.http.test.js",
      "scenario": "the real host lists the station for an explicit recovery and never adopts it automatically",
      "gate": "http"
    }
  ],
  "displays": [
    {
      "target": "a real MSIX install on Windows",
      "state": "blocked",
      "reason": "No real packaged install was used; the test builds the folder layout."
    },
    {
      "target": "installed build on Windows",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "START FRESH and ERASE EVERYTHING",
      "state": "covered",
      "test": "test/workspace-msix-recovery.test.js",
      "scenario": "automatic recovery ignores these roots and START FRESH acknowledges the ones it showed",
      "gate": "fast"
    },
    {
      "target": "interrupted copy and rollback on a real profile",
      "state": "blocked",
      "reason": "The fix plan asks for these on test profiles; none is recorded."
    }
  ]
}
