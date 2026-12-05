---
fingerprint: 27ad3b7b
slug: dossier-details-cut-at-290-chars-unannounced
title: Dossier details are cut at about 290 characters, and taglines at about 40, with no warning
surface: world
severity: P2
status: fixed
found: 2026-10-17
lane: op10-register
fix: 570791eb7
origin: customer
report: https://github.com/androoAGI/starnet-releases/issues/8
affected: v0.13.5; platform not given
family: visible-text-caps
installer: unverified
recovery: unconfirmed
---

# Dossier details are cut at about 290 characters, and taglines at about 40, with no warning

## Symptom

A detail or standing order longer than about 290 characters is cut when saved, with no counter or warning. The overall counter suggests there is room left, so the cut is easy to miss. Agent taglines are cut at about 40 characters the same way.

## Repro

1. In the Dossier, paste a detail longer than the per-detail cap and save.
2. Before the fix: the text is clipped at the cap while the briefing meter still shows room.
Pinned in test/visible-text-caps.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet-releases/issues/8 (2026-10-17). Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Source fixed for the missing warning. Source change 570791eb7 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.14.0). The dossier editors and the class and recipe tagline fields show a live character count against their real cap and warn when it is reached. The caps themselves are unchanged: a longer text is still not kept, which was the reporter's other acceptable outcome ("a counter or warning, or the full text kept"). The issue was never answered. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the issue, and the test's own header): the editor stopped typing and clipped a paste at the cap while the briefing meter read as room left. After: Run by the register lane on 2026-12-02 on trunk e856bc2dd: test/visible-text-caps.test.js (40 assertions) exited 0 with no FAIL line.

## Sibling coverage

{
  "adapters": [
    {
      "target": "providers",
      "state": "not-applicable",
      "reason": "The editors are page code; they do not depend on the provider."
    }
  ],
  "entrypoints": [
    {
      "target": "dossier detail editors and tagline fields",
      "state": "covered",
      "test": "test/visible-text-caps.test.js",
      "scenario": "each field shows a live count against its real cap and warns when it is reached",
      "gate": "fast"
    }
  ],
  "displays": [
    {
      "target": "the editors in a rendered app",
      "state": "blocked",
      "reason": "The page was not rendered by this lane."
    },
    {
      "target": "installed build on the reported platform (unknown)",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "restart",
      "state": "not-applicable",
      "reason": "The count is drawn while typing and keeps no state."
    }
  ]
}
