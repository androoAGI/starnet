---
fingerprint: ad729bef
slug: recruitment-bay-only-offers-respec
title: RECRUITMENT BAY only offers to re-spec the existing agent, so no new crew member can be recruited
surface: onboarding
severity: P2
status: fixed
found: 2026-10-14
lane: op10-register
fix: 7b9ce9b06
origin: customer
report: https://github.com/androoAGI/starnet/issues/117
affected: v0.13.3; macOS Apple Silicon; one existing agent and a second workstation built
family: crew-recruitment
installer: unverified
recovery: unconfirmed
---

# RECRUITMENT BAY only offers to re-spec the existing agent, so no new crew member can be recruited

## Symptom

With one agent and a second desk and computer built, the reporter opens Recruitment Bay to create another agent. The only choice is to deploy the class to the existing agent, with the line "re-specs instead - no new crew member".

## Repro

1. One existing agent; build a second workstation.
2. Open the bay through a door that only re-specs.
3. Before the fix: the panel is titled RECRUITMENT BAY while it can only re-spec.
Pinned in test/bay-intent.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/117 (2026-10-14). The fix commit quotes it and states the mechanism: the bay is opened by several doors, each picked its own mode, and the nameplate ignored the mode. Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Source fixed. Source change 7b9ce9b06 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.14.2). Every door into the bay names its intent, CREW > RECRUIT recruits, and the panel reads RECRUITMENT BAY only where it can recruit. The issue was never answered, so the reporter has not been told. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit): 15 failures of test/bay-intent.test.js on the parent commit; a class list that could only re-spec still read RECRUITMENT BAY. After: Run by the register lane on 2026-12-02 on trunk e856bc2dd: test/bay-intent.test.js (32 assertions) exited 0 with no FAIL line.

## Sibling coverage

{
  "adapters": [
    {
      "target": "providers",
      "state": "not-applicable",
      "reason": "The bay is page code; it does not depend on the provider."
    }
  ],
  "entrypoints": [
    {
      "target": "every door that opens the bay",
      "state": "covered",
      "test": "test/bay-intent.test.js",
      "scenario": "each open names a known intent and the nameplate follows the view",
      "gate": "fast"
    }
  ],
  "displays": [
    {
      "target": "the bay in a rendered app on a Mac",
      "state": "blocked",
      "reason": "The page was not rendered by this lane; the test reads the intent table and the open calls."
    },
    {
      "target": "installed build on macOS Apple Silicon",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "a recruit carried through to a new crew member on a real station",
      "state": "blocked",
      "reason": "This lane did not confirm a test completes a recruitment from the bay after the fix."
    }
  ]
}
