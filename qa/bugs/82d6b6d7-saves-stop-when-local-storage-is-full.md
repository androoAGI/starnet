---
fingerprint: 82d6b6d7
slug: saves-stop-when-local-storage-is-full
title: Saves silently stop when the browser's local storage is full, and the in-app update is then blocked
surface: sessions
severity: P1
status: fixed
found: 2026-10-15
lane: op10-register
fix: e94a205e3
origin: customer
report: https://github.com/androoAGI/starnet-releases/issues/4
affected: v0.13.2; macOS Apple Silicon; a station whose saved document had reached the browser's storage limit
family: save-lifecycle
installer: unverified
recovery: unconfirmed
---

# Saves silently stop when the browser's local storage is full, and the in-app update is then blocked

## Symptom

Settings changes stop being saved (an agent's reasoning effort reverts after a reload), the only sign is a banner about freeing storage, and the in-app update stops before downloading because the save check fails. Sessions made after the last good save exist only in the open window.

## Repro

1. Grow the station until the origin's local storage is full.
2. Change a setting and reload: it reverts.
3. Start the in-app update: it stops at the save check.
Pinned in test/save-quota-writethrough.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet-releases/issues/4 (2026-10-15) with the reporter's measurements (the origin 504 bytes under its limit) and two independent blockers read from the code: the station file was only sent when the browser write succeeded, and a stale rating checkpoint made the station refuse every save. Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Source fixed for both blockers the report names. Source change e94a205e3 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.13.5). The save is built once and always queued for the station file, whatever the browser cache answers. For the second blocker, d7aaf09d5 and 235e56a50 (both in tag v0.14.0 and later): a save refused as growth-stale asks for a rating catch-up and retries, and a failed catch-up retries on a backoff. The reporter had not tested past v0.13.2 and the issue was never answered. Related open report: a save stuck just under the 16 MiB cap (record 9624f73b). Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the issue's own code reading, and the fix commit): a refused browser write meant nothing was sent to the station, so edits reverted on reload. After: Run by the register lane on 2026-12-02 on trunk e856bc2dd: test/save-quota-writethrough.test.js (80 assertions) and test/cloudsave-unknown.test.js (30) exited 0 with no FAIL line. The quota test is a known load flake in the full gate (record c9c58539); it passed alone here. The second blocker's two commits carry no test of their own that this lane identified.

## Sibling coverage

{
  "adapters": [
    {
      "target": "a browser store at its quota",
      "state": "covered",
      "test": "test/save-quota-writethrough.test.js",
      "scenario": "a refused cache write still queues the save for the station file and the stale cache entry is dropped",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "a save refused for a stale rating checkpoint",
      "state": "blocked",
      "reason": "The catch-up and retry shipped in d7aaf09d5 and 235e56a50; this lane did not identify the test that pins them."
    },
    {
      "target": "the in-app update's save check",
      "state": "blocked",
      "reason": "This lane did not confirm a test runs the update gate against a full browser store."
    }
  ],
  "displays": [
    {
      "target": "installed build on macOS Apple Silicon",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "boot with a station file the cache cannot hold",
      "state": "covered",
      "test": "test/cloudsave-unknown.test.js",
      "scenario": "boot resumes the station file from memory instead of a stale or removed cache entry",
      "gate": "fast"
    }
  ]
}
