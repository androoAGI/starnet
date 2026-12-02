---
fingerprint: 820b4058
slug: offline-backup-cannot-capture-encrypted-store
title: The documented offline backup cannot capture a packaged Windows station whose connector store is encrypted
surface: sessions
severity: P2
status: fixed
found: 2026-10-15
lane: op10-register
fix: c0becdd99
origin: customer
report: https://github.com/androoAGI/starnet/issues/119
affected: v0.13.3; Windows, packaged install; found by reading the recovery scripts, no backup was attempted
family: station-backup
installer: unverified
recovery: unconfirmed
---

# The documented offline backup cannot capture a packaged Windows station whose connector store is encrypted

## Symptom

The reporter wanted a verified recovery point before changing a production station. Reading the recovery module, they found it needs a connector-state reader for the encrypted connector store that the documented offline command does not supply, and asked for the supported backup, an isolated restore check, how a packaged app is pointed at a restored folder, and what proves a backup is complete.

## Repro

1. A packaged Windows install with encrypted connector state.
2. Run the documented offline recovery command of v0.13.3.
3. Before the fix (stated by the fix commit): the encrypted or locked connector store made it throw.
Pinned in test/station-recovery-packaged.test.js and test/station-recovery-backup.http.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/119 (2026-10-15), still open with no answer on 2026-12-02. The fix commit names the issue.

## Verdict

Source fixed. Source change c0becdd99 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.15.0). SETTINGS > APP & BACKUP > RECOVERY BUNDLE captures the station from the running app; the offline command ships beside the app's node, refuses a live station, and omits an encrypted or locked connector store with a report instead of throwing; a restore keeps the old folder as a rollback. The issue was never answered, so the reporter has not been told. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit): the offline command threw on an encrypted or locked connector store and a packaged install had no command it could run. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/station-recovery-packaged.test.js (101 assertions) exited 0 with no FAIL line. test/station-recovery-backup.http.test.js is registered in the http gate and was not run by this lane.

## Sibling coverage

{
  "adapters": [
    {
      "target": "encrypted connector store",
      "state": "covered",
      "test": "test/station-recovery-packaged.test.js",
      "scenario": "the store is omitted and named in the report instead of throwing",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "RECOVERY BUNDLE on a real sidecar",
      "state": "covered",
      "test": "test/station-recovery-backup.http.test.js",
      "scenario": "a station with an encrypted connector store is captured and reported",
      "gate": "http"
    },
    {
      "target": "offline command beside the app's node",
      "state": "covered",
      "test": "test/station-recovery-packaged.test.js",
      "scenario": "the packaged layout runs the command and it refuses a live station",
      "gate": "fast"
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
      "target": "restore of a real populated station on Windows",
      "state": "blocked",
      "reason": "The hand-off asks for a restore on an existing station including geometry and protected state; none is recorded."
    }
  ]
}
