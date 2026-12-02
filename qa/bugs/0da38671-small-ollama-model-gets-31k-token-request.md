---
fingerprint: 0da38671
slug: small-ollama-model-gets-31k-token-request
title: A one-word request to a small local Ollama model sends about 31K tokens and spills to the CPU
surface: providers
severity: P2
status: fixed
found: 2026-11-30
lane: agent/wave3-0155
fix: ef3dc3c53
origin: customer
report: Customer email in the 2026-11-30 support intake (local Ollama times out on a one-word request); sanitized, no mailbox link kept here
affected: v0.15.0; Windows; a 4B model on 8 GB of video memory. found is the intake date; the mail's own date is not recorded in the intake plan
family: execution-configuration
installer: unverified
recovery: unconfirmed
---

# A one-word request to a small local Ollama model sends about 31K tokens and spills to the CPU

## Symptom

A one-word request to a 4B local model takes about 31K tokens, StarNet shows a 64K window, and the reply times out. The same model answers directly in Ollama at an 8K window.

## Repro

1. A local Ollama model of about 4B weights on an 8 GB card, with its own 8K window.
2. Send a one-word task from StarNet.
3. Before the fix: the request is 27 to 31K tokens, the window ladder asks for 32 to 64K, and StarNet's num_ctx overrides the window set on the model.
Pinned in test/ollama-small-fit.test.js and test/ollama-small-fit.e2e.test.js.

## Evidence

The 0.15.5 intake fix plan (11-30) confirms the request size from the code at v0.15.5 and adds that StarNet sent num_ctx on every request, overriding the user's own setting. The fix commit measured 26,758 estimated tokens before and 15,330 after on a fresh station.

## Verdict

Source fixed. Source change ef3dc3c53 is on local trunk feat/harness-backend only (merge 249ed0fb9; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. A model Ollama reports under 9B weights, or one seen spilling off the GPU, gets a lean request; the model's own window is a ceiling; a first request that cannot fit is refused before it is sent. Hosted and large models are asked nothing new. No real reply on an 8 GB card is recorded. The candidate that carried it, agent/wave3-0155 @ 4ab775bef, passed fast 1947/1947 and http 433/433 per the qa/STATUS.md digest of 2026-12-02; the merged-tree gate was queued, not finished, when this record was written. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit, measured on a fresh station): a one-word task needed 26,758 estimated tokens and a 32K window. After: 15,330 and a 16K window. Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/ollama-small-fit.test.js (54 assertions) exited 0 with no FAIL line. test/ollama-small-fit.e2e.test.js is registered in the http gate and was not run by this lane.

## Sibling coverage

{
  "adapters": [
    {
      "target": "Ollama native adapter facts and window",
      "state": "covered",
      "test": "test/ollama-small-fit.test.js",
      "scenario": "weight count and model window are read; the window is a ceiling",
      "gate": "fast"
    },
    {
      "target": "a real 4B model on an 8 GB card",
      "state": "blocked",
      "reason": "No real model was run; the plan asks for a real READY reply on that hardware class."
    }
  ],
  "entrypoints": [
    {
      "target": "a run through a real sidecar",
      "state": "covered",
      "test": "test/ollama-small-fit.e2e.test.js",
      "scenario": "a small local model gets a request it can hold, or a refusal before dispatch",
      "gate": "http"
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
      "target": "model switch and long history after the lean first request",
      "state": "blocked",
      "reason": "This lane did not confirm these cases are driven by the two tests."
    }
  ]
}
