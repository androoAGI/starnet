---
fingerprint: f613f902
slug: device-signin-done-in-browser-app-disconnected
title: A device sign-in finishes in the browser but the app still shows disconnected after a restart
surface: providers
severity: P1
status: fixed
found: 2026-11-30
lane: agent/wave3-0155
fix: fc2306ba7
origin: customer
report: Customer email in the 2026-11-30 support intake (ChatGPT sign-in completes in the browser, desktop stays disconnected); sanitized, no mailbox link kept here
affected: v0.15.4; macOS Apple Silicon. found is the intake date; the mail's own date is not recorded in the intake plan
family: signin-account-state
installer: unverified
recovery: unconfirmed
---

# A device sign-in finishes in the browser but the app still shows disconnected after a restart

## Symptom

The customer completes the ChatGPT device authorization in the browser. Back in the app the provider still shows disconnected, also after restarting.

## Repro

1. Start a device sign-in.
2. Approve it in the browser, then close, hide or restart the app before its page asks again.
3. Before the fix: the code is never exchanged and the app says disconnected. Separately: one failed status read paints disconnected and is never retried.
Pinned in test/device-login-poller.test.js, test/auth-status-hold.test.js and test/device-signin-hold.e2e.test.js.

## Evidence

The 0.15.5 intake fix plan (11-30) confirms both mechanisms from the code at v0.15.5 and says which of the two this customer hit is not known.

## Verdict

Source fixed for both confirmed ways to this symptom. Source change fc2306ba7 is on local trunk feat/harness-backend only (merge db15ff5b8; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. The station polls each device sign-in itself and runs the exchange exactly once; the companion commit 1a68ec9f7 makes a failed status read keep the last known state and ask again. Which path the customer hit was never established, and a third cause on their Mac cannot be ruled out from here. The candidate that carried it, agent/wave3-0155 @ 4ab775bef, passed fast 1947/1947 and http 433/433 per the qa/STATUS.md digest of 2026-12-02; the merged-tree gate was queued, not finished, when this record was written. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the intake plan, code read at v0.15.5): a device code was exchanged only while the page polled, and a failed status read showed disconnected with no retry. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/device-login-poller.test.js (40 assertions) and test/auth-status-hold.test.js (31) exited 0 with no FAIL line. test/device-signin-hold.e2e.test.js is registered in the http gate and was not run by this lane.

## Sibling coverage

{
  "adapters": [
    {
      "target": "ChatGPT, Grok and Kimi device codes",
      "state": "covered",
      "test": "test/device-login-poller.test.js",
      "scenario": "one poller per device code, honours slow_down, ends at the deadline, exchanges once",
      "gate": "fast"
    },
    {
      "target": "a real provider account",
      "state": "blocked",
      "reason": "Real accounts were not used; the e2e runs against a local fake auth server."
    }
  ],
  "entrypoints": [
    {
      "target": "sign-in start on a real sidecar",
      "state": "covered",
      "test": "test/device-signin-hold.e2e.test.js",
      "scenario": "an approved sign-in is not lost when the page stops asking",
      "gate": "http"
    }
  ],
  "displays": [
    {
      "target": "brain screen and Settings status",
      "state": "covered",
      "test": "test/auth-status-hold.test.js",
      "scenario": "a failed status read never paints a working sign-in as disconnected",
      "gate": "fast"
    },
    {
      "target": "installed build on macOS Apple Silicon",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "full app relaunch on a Mac with a locked keychain",
      "state": "blocked",
      "reason": "The fix plan asks for a relaunch and a locked-keychain case; neither is recorded on a Mac."
    }
  ]
}
