---
fingerprint: 9624f73b
slug: station-save-stops-advancing-near-16-mib-cap
title: The main station save stops advancing just under the 16 MiB save cap
surface: sessions
severity: P1
status: open
found: 2026-12-01
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/207
affected: v0.15.4; Windows
family: save-lifecycle
installer: unverified
recovery: unconfirmed
---

# The main station save stops advancing just under the 16 MiB save cap

## Symptom

The reporter's main station save is 558 bytes under the 16 MiB cap. Run logs keep updating but the main save has not advanced. They have backed it up and ask whether there is a supported way to pack older sessions without losing chats or editing the live save by hand.

## Repro

1. A busy station on v0.15.4 whose saved document has grown to just under 16 MiB.
2. Keep working.
3. Reported result: the main save no longer advances.
Not reproduced by this lane. The cap is the save route's limit in sidecar/index.js; history packing is exercised in test/packed-history.writers.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/207 (2026-12-01), written in character, with no diagnostics pasted. It is the newest report in this intake and has no answer.

## Verdict

Open. Whether the save is being refused at the cap, and what the station shows the Commander when it is, has not been measured on a save of that size. A related record, 45c13fa3 (quiet routine sessions filling the save), is source fixed but is not shown to be this station's growth. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


