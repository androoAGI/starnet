---
fingerprint: 9c1a413b
slug: delegation-fails-with-generic-startup-error
title: Delegation to an existing agent fails with a generic worker startup error
surface: autonomy
severity: P2
status: open
found: 2026-11-07
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/177
affected: Build and platform not given (the issue has a title and no body)
family: run-lifecycle
installer: unverified
recovery: unconfirmed
---

# Delegation to an existing agent fails with a generic worker startup error

## Symptom

A lead agent's delegation to an agent that already exists fails, and the lead reports only a generic worker startup error.

## Repro

Not reproducible from the report: it has no steps. The fix lane described the mechanism it found: every up-front refusal of a worker returned nothing, and the delegation tools read every empty return as "the concurrent-agent cap was full, or a provider sign-in is needed". Pinned in test/delegation-refusal-177.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/177 (2026-11-07), title only.

## Verdict

Open. Source change bfed7a0ac is an ancestor of the public v0.15.5 tag (first tag containing it: v0.15.2). It makes a worker that could not start say the host's real reason and retries only a passing refusal. That replaces the generic error with a named one; the reason this reporter's worker did not start was never captured, so the underlying refusal may still stand. The intake asks for the exact named refusal if it persists. Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/delegation-refusal-177.test.js exited 0 with no FAIL line. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


