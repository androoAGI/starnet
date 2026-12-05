---
fingerprint: 484242ca
slug: custom-endpoint-rejects-key-at-provider-check
title: A custom OpenAI-compatible endpoint (Hermes Agent) logs an invalid API key for StarNet's provider check
surface: providers
severity: P2
status: open
found: 2026-12-01
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/208
affected: macOS Apple Silicon; the form says v0.15.5 and the report body says v0.15.4; a local endpoint on the loopback address
family: B1-credential-sources
installer: unverified
recovery: unconfirmed
---

# A custom OpenAI-compatible endpoint (Hermes Agent) logs an invalid API key for StarNet's provider check

## Symptom

The same endpoint and key answer health, model discovery and chat through curl. Configured as StarNet's CUSTOM provider, the endpoint logs an invalid API key warning for GET /v1/models from a node client, so the provider cannot be saved or used.

## Repro

1. Run a local OpenAI-compatible server that requires a bearer key.
2. Add it under CUSTOM with its URL and key.
3. Reported result: the server logs an invalid key on the models request.
Not reproduced by this lane. The key check's request shape is covered by test/provider-key-check.test.js and test/custom-provider-model-id.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/208 (2026-12-01), text only; the diagnostics block is empty.

## Verdict

Open, untriaged: filed two days before this record and after the 11-30 intake. What header the key check sent on the reporter's machine has not been captured. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


