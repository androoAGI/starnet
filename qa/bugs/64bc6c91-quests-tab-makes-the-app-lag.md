---
fingerprint: 64bc6c91
slug: quests-tab-makes-the-app-lag
title: Opening the Quests tab makes the whole app lag for 10 to 20 seconds per click
surface: world
severity: P2
status: open
found: 2026-10-07
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/85 (the same reporter's https://github.com/androoAGI/starnet/issues/84 is a diagnostics paste made minutes earlier and is counted here)
affected: v0.13.0; Windows x64; 3 agents; app up for three days
family: response-latency
installer: unverified
recovery: unconfirmed
---

# Opening the Quests tab makes the whole app lag for 10 to 20 seconds per click

## Symptom

A quest asked the reporter to retry three earlier errors and report if they failed again. When they opened the Quests tab the whole program became very slow, taking 10 to 20 seconds before a click registered. A chat message sent to the Overseer during that time failed.

## Repro

Not reproduced: the reporter's quest history was never captured. Steps as reported: leave the app up for days, open the Quests tab. The quest ledger is exercised in test/questledgerstore.test.js.

## Evidence

Public issues https://github.com/androoAGI/starnet/issues/85 and https://github.com/androoAGI/starnet/issues/84 (2026-10-07), both with the app's diagnostics block. The recent errors listed there are provider answers (an unknown model id and a provider-side credit balance), not app faults; the diagnostics do not show what made the tab slow. Raw diagnostics stay in the issues. Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Open, no code change tied to this report. The 11-30 intake lists both issues as a historical retest: capture the affected quest history on a current copy; generic quest changes do not establish recovery. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


