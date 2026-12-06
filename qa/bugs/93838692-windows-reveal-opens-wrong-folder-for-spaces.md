---
fingerprint: 93838692
slug: windows-reveal-opens-wrong-folder-for-spaces
title: Windows: the open-folder control opens the default folder when the file path has spaces
surface: release
severity: P2
status: fixed
found: 2026-11-15
lane: agent/wave3-0155
fix: f4eac56db
origin: customer
report: https://github.com/androoAGI/starnet/pull/188 (a contributor reported it with a patch; the patch is not merged)
affected: Windows desktop; present in the v0.15.5 tag per the intake
family: desktop-reveal
installer: unverified
recovery: unconfirmed
---

# Windows: the open-folder control opens the default folder when the file path has spaces

## Symptom

On Windows, the folder control beside a saved file opens Explorer on its default folder instead of selecting the file when the path contains a space.

## Repro

1. Windows desktop app, a deliverable saved under a folder whose name has a space.
2. Press the folder control.
3. Before the fix: Explorer opens its default folder.
Pinned in test/desktop-artifact-open.test.js.

## Evidence

Public pull request https://github.com/androoAGI/starnet/pull/188 (2026-11-15). The fix commit states the mechanism in src-tauri/src/main.rs: the select switch was passed through standard argument quoting, which wraps the whole token so Explorer does not read the switch.

## Verdict

Source fixed. Source change f4eac56db is on local trunk feat/harness-backend only (merge 4b19bc2fe; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. The switch is built as a raw argument with the path quoted. The pull request itself was not merged (it also removed the launch confirmation and bundled unrelated changes); the contributor is credited in the commit. The candidate that carried it, agent/wave3-0155 @ 4ab775bef, passed fast 1947/1947 and http 433/433 per the qa/STATUS.md digest of 2026-12-02; the merged-tree gate was queued, not finished, when this record was written. Not driven on a real Windows desktop build. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit): a path with spaces reached Explorer as one quoted token and the select switch was ignored. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/desktop-artifact-open.test.js (22 assertions) exited 0 with no FAIL line. That test is a source contract; the Rust unit test for the argument helper runs only in a cargo build, which this lane did not run.

## Sibling coverage

{
  "adapters": [
    {
      "target": "Windows reveal argument",
      "state": "covered",
      "test": "test/desktop-artifact-open.test.js",
      "scenario": "the reveal builds the select switch with the path quoted and passes it raw",
      "gate": "fast"
    },
    {
      "target": "macOS and Linux reveal",
      "state": "not-applicable",
      "reason": "Their branches are unchanged by the fix."
    }
  ],
  "entrypoints": [
    {
      "target": "folder control on a saved file",
      "state": "covered",
      "test": "test/desktop-artifact-open.test.js",
      "scenario": "the folder control reveals the exact canonical artifact through the host",
      "gate": "fast"
    }
  ],
  "displays": [
    {
      "target": "Explorer on an installed Windows build",
      "state": "blocked",
      "reason": "No installed build with the change opened Explorer on a path with spaces, an ampersand or non-ASCII characters."
    }
  ],
  "lifecycle": [
    {
      "target": "restart",
      "state": "not-applicable",
      "reason": "The control keeps no state between launches."
    }
  ]
}
