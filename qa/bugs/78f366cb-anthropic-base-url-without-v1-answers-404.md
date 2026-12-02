---
fingerprint: 78f366cb
slug: anthropic-base-url-without-v1-answers-404
title: Anthropic key check answers HTTP 404 when ANTHROPIC_BASE_URL is set the SDK way (no /v1)
surface: providers
severity: P2
status: fixed
found: 2026-11-16
lane: op10-register
fix: bea0c0f2b
origin: customer
report: https://github.com/androoAGI/starnet/issues/190 (a contributor patch for the same symptom is open as https://github.com/androoAGI/starnet/pull/202, not merged)
affected: v0.15.0; Windows 10, per-user install; ANTHROPIC_BASE_URL inherited from the launching process
family: B1-credential-sources
installer: unverified
recovery: unconfirmed
---

# Anthropic key check answers HTTP 404 when ANTHROPIC_BASE_URL is set the SDK way (no /v1)

## Symptom

With ANTHROPIC_BASE_URL set to the API host with no /v1, as Anthropic's own SDKs write it, Wake Overseer with a valid Anthropic key fails: "could not start - the provider's model list answered HTTP 404 - nothing was saved", and the model picker says the catalog is offline.

## Repro

1. Set ANTHROPIC_BASE_URL=https://api.anthropic.com in the environment StarNet starts in.
2. First run, Anthropic (API key), any valid key, Wake Overseer.
3. Before the fix: the key check asks the host root for /models and gets 404.
Pinned in test/anthropic-sdk-base-url.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/190 (2026-11-16) with the 404 line and the code path. The fix commit states the same mechanism.

## Verdict

Source fixed. Source change bea0c0f2b is an ancestor of the public v0.15.5 tag (first tag containing it: v0.15.5). A base that names no version is asked with /v1 first, and a failed key check now says the URL it asked and which layer the base URL came from. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the issue's own reproduction, and the fix commit): the key check asked <host>/models and answered HTTP 404 with nothing saved. After: test/anthropic-sdk-base-url.test.js. Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/anthropic-sdk-base-url.test.js (54 assertions) and test/provider-key-check.test.js exited 0 with no FAIL line.

## Sibling coverage

{
  "adapters": [
    {
      "target": "Anthropic adapter with a versionless base URL",
      "state": "covered",
      "test": "test/anthropic-sdk-base-url.test.js",
      "scenario": "a bare host is asked with /v1, a base that ends in a version is used as written",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "key check and model list",
      "state": "covered",
      "test": "test/anthropic-sdk-base-url.test.js",
      "scenario": "the key check reaches the versioned model list under a bare-host base instead of answering 404",
      "gate": "fast"
    },
    {
      "target": "a run after setup on the reporter's machine",
      "state": "blocked",
      "reason": "Only the adapter and the key check are tested; no run was driven with the variable set on a real install."
    }
  ],
  "displays": [
    {
      "target": "installed build on Windows 10",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "restart with the variable still set",
      "state": "blocked",
      "reason": "No test restarts a station with the environment variable present; the adapter resolves the root per call."
    }
  ]
}
