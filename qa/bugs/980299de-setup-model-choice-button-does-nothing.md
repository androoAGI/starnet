---
fingerprint: 980299de
slug: setup-model-choice-button-does-nothing
title: The model-choice button in setup does nothing
surface: onboarding
severity: P2
status: open
found: 2026-11-30
lane: op10-register
fix:
origin: customer
report: Customer email in the 2026-11-30 support intake (inert model-choice button during setup); sanitized, no mailbox link kept here
affected: OS and version missing from the report. found is the intake date; the mail's own date is not recorded in the intake plan
family: genesis-provider-credential-selection
installer: unverified
recovery: unconfirmed
---

# The model-choice button in setup does nothing

## Symptom

During setup the customer presses the button that chooses the model and nothing opens.

## Repro

Not reproduced. The intake plan found no dead handler. On a web view without the dialog showModal call the picker would not open; that case is pinned in test/model-pick-fallback.test.js.

## Evidence

The 11-30 support intake: one report, with the operating system and app version missing.

## Verdict

Open. Source change 5fc31479c is on local trunk feat/harness-backend only (merge f90717d67; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. The picker opens without showModal (an older WebKit). The plan labels that a hypothesis: the customer's OS and web view were never obtained. No cause is established for this report. Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/model-pick-fallback.test.js exited 0 with no FAIL line. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


