---
fingerprint: 59c79314
slug: live-reply-shows-on-one-paired-device-only
title: A live reply shows on only one device when a phone and the PC have the same conversation open
surface: channels
severity: P2
status: fixed
found: 2026-11-28
lane: agent/wave3-0155
fix: 9688f251e
origin: customer
report: A customer's comment on https://github.com/androoAGI/starnet/issues/205 (the issue itself is a feature request for a native phone app and is not this record)
affected: Build not stated in the comment; Remote phone access with the desktop station
family: remote-live-sync
installer: unverified
recovery: unconfirmed
---

# A live reply shows on only one device when a phone and the PC have the same conversation open

## Symptom

With phone access set up through Remote, live chat replies appear on the phone or on the PC, not both at once. The reply is there on the other device afterwards.

## Repro

1. Pair a phone with Remote and open the same conversation on phone and desk.
2. Send from the desk: before the fix the phone shows nothing until the thread is reopened.
3. Send from the phone: the desk reads the reply back only by reloading the history.
Pinned in test/remote-desk-mirror.test.js, test/desk-foreign-refresh.test.js and test/remote-desk-live.e2e.test.js.

## Evidence

Public comment on https://github.com/androoAGI/starnet/issues/205 (2026-11-28). The intake plan confirms from the code at v0.15.5 that desk runs were never mirrored to phones and phone runs reached the desk only as a tee view.

## Verdict

Source fixed. Source change 9688f251e is on local trunk feat/harness-backend only (merge 4c67ec945; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. A desk run mirrors its frames to the live paired sessions with no push; the second commit of the same merge, 294087fb5, makes the desk read a phone's reply into the open chat without moving the reader. The candidate that carried it, agent/wave3-0155 @ 4ab775bef, passed fast 1947/1947 and http 433/433 per the qa/STATUS.md digest of 2026-12-02; the merged-tree gate was queued, not finished, when this record was written. Not proven with a real phone. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the intake plan, code read at v0.15.5): each device streamed only the runs it started. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/remote-desk-mirror.test.js (15 assertions) and test/desk-foreign-refresh.test.js (61 assertions) exited 0 with no FAIL line. test/remote-desk-live.e2e.test.js is registered in the http gate and was not run by this lane.

## Sibling coverage

{
  "adapters": [
    {
      "target": "desk run to paired phone",
      "state": "covered",
      "test": "test/remote-desk-mirror.test.js",
      "scenario": "the run-frame maker and the mirror decision: one copy, no push, only conversations the phone lists",
      "gate": "fast"
    },
    {
      "target": "phone run to open desk chat",
      "state": "covered",
      "test": "test/desk-foreign-refresh.test.js",
      "scenario": "a reply another device wrote is read in without moving the reader, the draft or focus",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "real sidecar with a paired session",
      "state": "covered",
      "test": "test/remote-desk-live.e2e.test.js",
      "scenario": "a reply shows live on every paired device, not only the one that started it",
      "gate": "http"
    }
  ],
  "displays": [
    {
      "target": "a physical phone browser",
      "state": "blocked",
      "reason": "No real phone was used; backgrounding, reconnect and network switch on a device are unproven."
    },
    {
      "target": "installed build on the desktop",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "phone disconnect and reconnect mid-stream",
      "state": "blocked",
      "reason": "This lane did not confirm a test drops and restores the phone link during a stream."
    }
  ]
}
