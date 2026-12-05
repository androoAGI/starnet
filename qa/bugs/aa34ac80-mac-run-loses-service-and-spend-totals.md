---
fingerprint: aa34ac80
slug: mac-run-loses-service-and-spend-totals
title: A Mac run loses the local service mid-run, retries, and its spend totals go missing
surface: providers
severity: P1
status: open
found: 2026-11-30
lane: op10-register
fix:
origin: customer
report: Customer email in the 2026-11-30 support intake (failed runs, retries and missing spend totals, with one follow-up); sanitized, no mailbox link kept here
affected: v0.15.4; macOS Apple Silicon. found is the intake date; the mail's own date is not recorded in the intake plan
family: work-and-spend-truth
installer: unverified
recovery: unconfirmed
---

# A Mac run loses the local service mid-run, retries, and its spend totals go missing

## Symptom

During a run the station's local service is lost. The run is retried, the spend totals for the period show as missing, and the customer reports being charged for work that failed.

## Repro

Not reproduced: why the local service stopped on that Mac is unknown. The spend half is reproducible in a harness: interrupt a run after it finished priced calls and read SPENDING LIMITS. Pinned in test/spend-measured-floor.test.js and test/spend-measured-floor.http.test.js.

## Evidence

The 0.15.5 intake fix plan (11-30): totals are empty by design while an interrupted run's receipt is open; a paid retry loop after an interruption existed in v0.15.4 and was changed in v0.15.5; the support reply attributed this customer's costs to their own API key. None of that was re-measured by this lane.

## Verdict

Open. Two related source changes, neither of which explains the lost service: 7efc0216a (a run interrupted again while recovering asks before it retries; first in v0.15.5) and c2758f3c8 on local trunk only (merge 6caedc3fc, not pushed: an interrupted run's open receipt shows the measured floor of the calls it finished). On 2026-12-05 (Operation 1.0 candidate 2a8721dd2, Windows) test/spend-measured-floor.test.js and test/recovery-ask-again.test.js passed inside the fast gate (1,961/1,961) and test/spend-measured-floor.http.test.js passed inside the http gate (441/441); those exercise the spend-floor and retry-ask paths on Windows source ONLY. The crash on the customer's Apple Silicon Mac has no established cause, UNPROVEN on macOS (no local Mac available), and the charge itself belongs to the private billing queue. Not verified: any installed build, any Mac, the reporter's machine, or the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


