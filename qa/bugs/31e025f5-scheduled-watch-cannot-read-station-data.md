---
fingerprint: 31e025f5
slug: scheduled-watch-cannot-read-station-data
title: A scheduled watch cannot read station tasks, status, routines or sessions that the same agent reads in chat
surface: autonomy
severity: P2
status: fixed
found: 2026-11-27
lane: agent/wave3-0155
fix: b4348831e
origin: customer
report: https://github.com/androoAGI/starnet/issues/204
affected: v0.15.4 (app and harness); Windows
family: unattended-capabilities
installer: unverified
recovery: unconfirmed
---

# A scheduled watch cannot read station tasks, status, routines or sessions that the same agent reads in chat

## Symptom

An interactive agent session reads the station task board. A scheduled watch set up to find items needing the Commander reports that it cannot discover task.list, station.status, station.settings, routine.list, session.list or session.peek, publishes a partial snapshot, and still completes as a success.

## Repro

1. Read task cards in chat with task.list.
2. Schedule a routine that looks for pending items across tasks, routines and sessions.
3. Before the fix: the six tools are not offered to the scheduled run.
Pinned in test/station-reader.test.js and test/station-reader-routine.e2e.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/204 (2026-11-27). The intake plan confirms from the code at v0.15.5 that no configuration could be sufficient: the six tools were granted only to a lead or owner run, and a scheduled fire never sets lead.

## Verdict

Source fixed, by an owner ruling recorded as an authority move. Source change b4348831e is on local trunk feat/harness-backend only (merge ef43d0f2c; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. A routine-triggered run gets a read-only station reader (task.list, station.status, routine.list, session.list, loop.list) answered from the saved station with no page open; an unreadable source reads UNAVAILABLE, never empty. session.peek and station.settings stay out on purpose, so the reporter's deliverables and session-content reads are still not available to a scheduled run. Delivery to a destination was never part of the reporter's test. The candidate that carried it, agent/wave3-0155 @ 4ab775bef, passed fast 1947/1947 and http 433/433 per the qa/STATUS.md digest of 2026-12-02; the merged-tree gate was queued, not finished, when this record was written. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the intake plan, code read at v0.15.5): a cron fire never held the six station tools, at Full Power too. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/station-reader.test.js (96 assertions) exited 0 with no FAIL line. test/station-reader-routine.e2e.test.js is registered in the http gate and was not run by this lane.

## Sibling coverage

{
  "adapters": [
    {
      "target": "routine-triggered run",
      "state": "covered",
      "test": "test/station-reader.test.js",
      "scenario": "the read-only station reader is conferred on a routine run and switched off by TASK DELEGATION",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "a cron fire with no page open",
      "state": "covered",
      "test": "test/station-reader-routine.e2e.test.js",
      "scenario": "a scheduled routine reads the saved station, empty told apart from unavailable",
      "gate": "http"
    },
    {
      "target": "Run Now on a routine",
      "state": "covered",
      "test": "test/station-reader.test.js",
      "scenario": "a manually triggered routine run is a reader run too",
      "gate": "fast"
    }
  ],
  "displays": [
    {
      "target": "the watch's published result on the reporter's dashboard",
      "state": "blocked",
      "reason": "No destination was connected in the report and none was driven here."
    },
    {
      "target": "installed build on Windows",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "unreadable save or degraded store",
      "state": "covered",
      "test": "test/station-reader.test.js",
      "scenario": "an unreadable save, loops file or routines store reads UNAVAILABLE, not empty",
      "gate": "fast"
    }
  ]
}
