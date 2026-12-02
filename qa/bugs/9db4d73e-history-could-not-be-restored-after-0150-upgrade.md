---
fingerprint: 9db4d73e
slug: history-could-not-be-restored-after-0150-upgrade
title: After the 0.15.0 upgrade every session says "Conversation history could not be restored" and holds each send
surface: sessions
severity: P1
status: fixed
found: 2026-11-08
lane: op10-register
fix: 83308317b
origin: customer
report: https://github.com/androoAGI/starnet/issues/178
affected: v0.15.0 (source 71e207b); Windows x64; conversations written before 0.15.0
family: history-restore
installer: unverified
recovery: unconfirmed
---

# After the 0.15.0 upgrade every session says "Conversation history could not be restored" and holds each send

## Symptom

Opening a conversation shows "Conversation history could not be restored. Your message is kept; try again when the connection returns." Every send is held, and trying again does not help.

## Repro

1. A station with more than eight closed transcript segments written by 0.14.x.
2. Upgrade to v0.15.0 and open a conversation.
3. Before the fix: the transcript read answers an error until enough reads go by, and the by-id reads fail for good.
Pinned in test/history-upgrade-178.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/178 (2026-11-08) with a screenshot and the session-continuity events (history-loading, history-unavailable, send held, repeated). The raw diagnostics stay in the issue.

## Verdict

Source fixed for the upgrade case this report shows. Source change 83308317b is an ancestor of the public v0.15.5 tag (first tag containing it: v0.15.2). The first proof after the upgrade reads every older segment once and records it. A second shipped change, 8a3dff4c3 (a torn last line of the active segment is set aside instead of failing closed for good), covers a different way to the same sentence. A later report of the same sentence on a modified 0.15.3 build is its own record. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit): a station with more than eight old segments answered the transcript read with an error and the by-id reads with 503 for good, and the page showed the sentence on every open. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/history-upgrade-178.test.js (62 assertions) and test/transcript-torn-tail-recovery.test.js (86 assertions) exited 0 with no FAIL line.

## Sibling coverage

{
  "adapters": [
    {
      "target": "transcripts written by 0.14.x",
      "state": "covered",
      "test": "test/history-upgrade-178.test.js",
      "scenario": "a conversation written before 0.15.0 loads on the first read after the upgrade",
      "gate": "fast"
    },
    {
      "target": "active segment with a torn last line",
      "state": "covered",
      "test": "test/transcript-torn-tail-recovery.test.js",
      "scenario": "a cut last row is set aside and the conversation reads again",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "transcript read and by-id reads",
      "state": "covered",
      "test": "test/history-upgrade-178.test.js",
      "scenario": "the display read and the cached-row check are answered instead of refused",
      "gate": "fast"
    }
  ],
  "displays": [
    {
      "target": "installed build on Windows",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    },
    {
      "target": "the reporter's station",
      "state": "blocked",
      "reason": "The original station was never retested; the hand-off asks for a retest of preserved chats."
    }
  ],
  "lifecycle": [
    {
      "target": "append after a torn tail",
      "state": "covered",
      "test": "test/transcript-torn-tail-append.test.js",
      "scenario": "the next append after a torn tail does not strand the fragment mid-segment",
      "gate": "fast"
    }
  ]
}
