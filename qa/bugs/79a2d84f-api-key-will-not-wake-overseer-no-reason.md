---
fingerprint: 79a2d84f
slug: api-key-will-not-wake-overseer-no-reason
title: An API key will not wake the Overseer and the reporter is given no reason
surface: onboarding
severity: P2
status: open
found: 2026-10-10
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/106
affected: Windows; first run (the form says "Genesis"); provider and build not given
family: genesis-provider-credential-selection
installer: unverified
recovery: unconfirmed
---

# An API key will not wake the Overseer and the reporter is given no reason

## Symptom

The reporter enters their API key and the Overseer does not wake. They do not know what they are doing wrong.

## Repro

Not reproducible from the report: it names no provider, no build and no error text. What a first-time user reads when the key check fails is pinned in test/wake-key-check-copy.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/106 (2026-10-10), two sentences, no diagnostics. Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Open. The 11-30 intake marks it as needing evidence: build, provider and the sanitized first error. Several key-check wording changes shipped since (for example a failed check now names the URL it asked and why), but none can be tied to a report with no provider or error. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


