---
fingerprint: a2dcee02
slug: ability-switches-look-per-agent-are-station-wide
title: Ability switches look per-agent but apply to every agent on the station
surface: world
severity: P2
status: fixed
found: 2026-10-17
lane: op10-register
fix: 8a76b85c5
origin: customer
report: https://github.com/androoAGI/starnet-releases/issues/10
affected: v0.13.5; platform not given
family: catalog-truth
installer: unverified
recovery: unconfirmed
---

# Ability switches look per-agent but apply to every agent on the station

## Symptom

Under Built-in abilities the reporter picks an agent in "Abilities of" and switches an ability off. The switch applies to every agent on the station, although the picker and the wording suggest it applies to the selected agent only.

## Repro

1. BUILD > CONNECT > Installed > Built-in abilities.
2. Pick an agent, flip a switch.
3. Before the fix: nothing on screen says the switch is station-wide.
Pinned in test/abilities-switch-scope.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet-releases/issues/10 (2026-10-17). Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Source fixed by wording, which is one of the two remedies the reporter suggested. Source change 8a76b85c5 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.14.0). The picker is captioned "Show abilities of" and a line right above the rows says each switch applies to every agent. The switches are still station-wide; per-agent switches would be a product change and are not built. The issue was never answered. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the issue, and the test's own header): the picker read "Abilities of <agent>" and the legend spoke only of "this agent". After: Run by the register lane on 2026-12-02 on trunk e856bc2dd: test/abilities-switch-scope.test.js (9 assertions) exited 0 with no FAIL line.

## Sibling coverage

{
  "adapters": [
    {
      "target": "providers",
      "state": "not-applicable",
      "reason": "The panel is page code; it does not depend on the provider."
    }
  ],
  "entrypoints": [
    {
      "target": "BUILT-IN ABILITIES panel",
      "state": "covered",
      "test": "test/abilities-switch-scope.test.js",
      "scenario": "the picker caption and the line above the rows say the switch is station-wide",
      "gate": "fast"
    }
  ],
  "displays": [
    {
      "target": "the panel in a rendered app",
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
      "reason": "The wording is static."
    }
  ]
}
