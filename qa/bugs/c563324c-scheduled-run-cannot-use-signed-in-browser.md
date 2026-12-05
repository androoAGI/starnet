---
fingerprint: c563324c
slug: scheduled-run-cannot-use-signed-in-browser
title: A scheduled or parallel run cannot use the signed-in browser
surface: autonomy
severity: P2
status: open
found: 2026-11-30
lane: op10-register
fix:
origin: customer
report: Customer email in the 2026-11-30 support intake (scheduled browser access to a logged-in site fails); sanitized, no mailbox link kept here
affected: Build and platform not recorded in the intake plan. found is the intake date; the mail's own date is not recorded in the intake plan
family: unattended-capabilities
installer: unverified
recovery: unconfirmed
---

# A scheduled or parallel run cannot use the signed-in browser

## Symptom

A scheduled routine, or a second run started while another holds the browser, cannot use the browser profile the customer signed in with. The run waits a few seconds and is refused, so work on a logged-in site does not happen.

## Repro

1. Sign in to a site in the station browser.
2. Start two runs that both need the browser, or let a scheduled run fire while another run holds it.
3. Before the change: the second run waits about 8 seconds, then refuses.
Pinned in test/browser-profile-fallback.test.js.

## Evidence

The 0.15.5 intake fix plan (11-30) confirms from the code at v0.15.5 that the signed-in profile is a single-holder lease and that the refusal was pinned on purpose ("never silently swap identity").

## Verdict

Open. Source change 209f539f4 is on local trunk feat/harness-backend only (merge 905be2dcf; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. On the owner's ruling the refusal becomes a fresh signed-out browser that says so on its first result. That lets public pages work; it does not give a scheduled run the customer's signed-in session, which is what the report asks for, so it is not recorded as this report's fix. The same customer group's report that a vendor connector's tools are missing in scheduled runs is by design (the routine needs the connectors grant) and is listed with the questions, not filed. Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/browser-profile-fallback.test.js exited 0 with no FAIL line. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


