---
fingerprint: 067390f5
slug: station-map-broken-and-slow-after-0133-update
title: After the 0.13.3 update the station map lost its floors and items and moves slowly
surface: world
severity: P2
status: open
found: 2026-10-13
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/114
affected: v0.13.3; Windows; an existing station updated in place
family: station-design-persistence
installer: unverified
recovery: unconfirmed
---

# After the 0.13.3 update the station map lost its floors and items and moves slowly

## Symptom

After updating to 0.13.3 all the flooring disappeared, props, walls and agent graphics look wrong, many items are missing from the map, and moving around the station is very slow.

## Repro

Not reproduced: the reporter's station was never captured. Steps as reported: update an existing station to v0.13.3 and open it. The station bake is frontend/app/stationbake.js (covered for read-back faults by test/stationbake.readback.test.js).

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/114 (2026-10-13) with one screenshot and no diagnostics. Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Open. The 11-30 intake marks it as needing reproduction: preserve the original map and verify floor and render state and timing. Whether items are missing from the saved station or only not drawn is unknown; that difference decides whether this is lost work. Severity is P2 while it is unreproduced, following the register's earlier practice for unreproduced historical reports; it should be raised if a saved station is shown to have lost items. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


