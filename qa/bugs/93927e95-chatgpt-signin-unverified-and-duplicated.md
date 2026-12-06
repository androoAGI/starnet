---
fingerprint: 93927e95
slug: chatgpt-signin-unverified-and-duplicated
title: A ChatGPT sign-in reads SIGNED IN UNVERIFIED, is stored twice, and removing the copy removes both
surface: providers
severity: P1
status: fixed
found: 2026-11-17
lane: op10-register
fix: dcec77886
origin: customer
report: https://github.com/androoAGI/starnet/issues/193
affected: v0.15.0; Windows; ChatGPT subscription sign-in (the reporter says other providers behave alike)
family: signin-account-state
installer: unverified
recovery: unconfirmed
---

# A ChatGPT sign-in reads SIGNED IN UNVERIFIED, is stored twice, and removing the copy removes both

## Symptom

After signing in to ChatGPT with an existing account, the app shows SIGNED IN - UNVERIFIED and two account entries with the same email. Removing the duplicate made both entries disappear. The reporter could not run agents on their subscription and bought StarNet credit instead.

## Repro

1. Sign in to ChatGPT in the provider settings.
2. Before the fix (reproduced by the fix lane on v0.15.4): the sign-in reads UNVERIFIED until a page probes it, the same account can be stored as the first sign-in and as an extra, and removing the copy leaves no account row drawn.
Pinned in test/signin-accounts.invariant.test.js and test/signin-account-states.e2e.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/193 (2026-11-17, no diagnostics attached). The fix commit records the reproduction on v0.15.4.

## Verdict

Source fixed for the sign-in states. Source change dcec77886 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.15.5). One account state machine: an added account another entry already holds is refused before anything is stored, a removal touches that entry only, and the station asks the provider about a sign-in itself. The reporter's credit spend and refund request are a private billing matter and are not covered by this record. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit, reproduced on v0.15.4): UNVERIFIED until a page probe, one account stored twice, and removing the copy left the first sign-in with no row. The commit states test/signin-account-states.e2e.test.js is red on the v0.15.4 tag. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/signin-accounts.invariant.test.js (32642 assertions over 24 seeds) exited 0 with no FAIL line. The e2e is registered in the http gate and was not run by this lane.

## Sibling coverage

{
  "adapters": [
    {
      "target": "ChatGPT and Claude Code account rows",
      "state": "covered",
      "test": "test/signin-accounts.invariant.test.js",
      "scenario": "the account state machine walked at random through the real route handler, stores and page renderers",
      "gate": "fast"
    },
    {
      "target": "Grok and Kimi sign-ins named by the reporter as \"other providers\"",
      "state": "blocked",
      "reason": "The reporter did not say which other providers; no per-provider run was matched to the report."
    }
  ],
  "entrypoints": [
    {
      "target": "add account, sign in again and remove on a real sidecar",
      "state": "covered",
      "test": "test/signin-account-states.e2e.test.js",
      "scenario": "every sign-in has one state; a copy is refused; removing one account removes one",
      "gate": "http"
    }
  ],
  "displays": [
    {
      "target": "Settings account rows",
      "state": "covered",
      "test": "test/signin-accounts.invariant.test.js",
      "scenario": "one row per account drawn from the station's state",
      "gate": "fast"
    },
    {
      "target": "installed build on Windows",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "token renewal on a real subscription",
      "state": "blocked",
      "reason": "Real provider accounts were not used; the check after a renewal is exercised with a fake provider only."
    }
  ]
}
