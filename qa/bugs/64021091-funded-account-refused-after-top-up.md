---
fingerprint: 64021091
slug: funded-account-refused-after-top-up
title: A funded StarNet account is refused runs and its balance does not update after a top-up
surface: providers
severity: P1
status: open
found: 2026-11-10
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/182 and one Customer email in the 2026-11-30 support intake (funded account, chat answers 429); sanitized, no mailbox link kept here
affected: Windows, the newest build as of 2026-11-10 (reporter's words); the emailed account's build is not recorded in the intake plan
family: managed-credit-refusal
installer: unverified
recovery: unconfirmed
---

# A funded StarNet account is refused runs and its balance does not update after a top-up

## Symptom

The reporter added funds, but runs still said the account did not have enough, the in-app refresh did not change the balance, and they could not sign the station out to re-link. A second customer could read models and balance on a funded account while chat answered HTTP 429 and the app said the model provider was busy; the intake records that account as locked out for more than a day.

## Repro

1. Run a linked StarNet account low, add funds on the website.
2. Press the in-app balance refresh, then start a run.
3. Reported result: the old balance and a refusal. The emailed case: the run answers 429 while the balance reads funded.
Not reproduced by this lane. The wording half is pinned in test/errorclass.test.js and test/friendlyerror.test.js; the balance re-read and unlink in test/credits-route-1108.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/182 (2026-11-10, no diagnostics attached). The 0.15.5 intake fix plan (11-30) records the emailed 429 case and states, from reading the cloud code, that the 429 is StarNet's own limit of 8 calls in flight per account, which the desktop classed as a provider rate limit.

## Verdict

Open. Related source changes, none proven to end either customer's refusal end-to-end: e52fad544 and ed4321f44 (a station whose account cannot be read can still sign out; an empty wallet's first advice is to top up; both in tag v0.15.2 and later), 7f9de8b2f and 7dece794e (a top-up shows by itself, UNLINK stays in reach; both first in v0.15.5), bc285ca29 on local trunk only (merge 956f6eb7a, not pushed: the in-flight 429 is said as StarNet's own limit), and 7bca9d252 on local trunk only (2026-12-05, merge 42bd6c11c inside Operation 1.0 candidate 2a8721dd2, digest 22443a723, not pushed: handleRun and runOnceCore now join/retry retryCreditsSelfHealIfDue() so funded StarNet accounts are not refused after a transient boot self-heal outage; pinned in test/credits-topup-live.http.test.js, green in 2a8721dd2 http gate 441/441). Kept open because the intake also names a cloud-side change for leaked in-flight holds (deployed cloud commit not checked here), neither customer account has been retested against live cloud, and the financial outcome belongs to the private billing queue. Not verified: any installed build, live StarNet cloud deployment, the reporters' machines, or their retests. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


