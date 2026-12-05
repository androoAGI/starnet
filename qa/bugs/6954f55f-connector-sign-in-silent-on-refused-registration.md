---
fingerprint: 6954f55f
slug: connector-sign-in-silent-on-refused-registration
title: A connector's SIGN IN shows nothing when the vendor refuses app registration (Fiverr)
surface: channels
severity: P2
status: fixed
found: 2026-11-30
lane: agent/wave3-0155
fix: c919bd282
origin: customer
report: Customer email in the 2026-11-30 support intake (a marketplace connector whose Sign In has no visible result); sanitized, no mailbox link kept here
affected: v0.15.4; macOS. found is the intake date; the mail's own date is not recorded in the intake plan
family: connector-signin
installer: unverified
recovery: unconfirmed
---

# A connector's SIGN IN shows nothing when the vendor refuses app registration (Fiverr)

## Symptom

The connector lists its nine public tools, but pressing Sign In appears to do nothing. The reporter traced the registration call to an HTTP 403 with a bot-check page from the vendor.

## Repro

1. Add a remote connector whose vendor answers dynamic client registration with 403 and a web page.
2. Press SIGN IN on its row.
3. Before the fix: the error is written at the bottom of the pane, off screen.
Pinned in test/connector-dcr-refused.e2e.test.js, test/mcp.oauth.test.js and test/connectors-ui.test.js.

## Evidence

The 0.15.5 intake fix plan (11-30) confirms from the code at v0.15.5 that the error was not swallowed but written out of view in frontend/app/windows/connectors.js.

## Verdict

Source fixed for the silent result. Source change c919bd282 is on local trunk feat/harness-backend only (merge 105100cef; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. A refused registration says whose host refused, never its page, with code dcr_refused; the companion commit 32757e6d3 puts the answer on the failing row, keeps it until the next sign-in or reload, and makes a double-click start one flow. The vendor's 403 itself is the vendor's decision and still stands: private sign-in to that service is not made to work by this change. The candidate that carried it, agent/wave3-0155 @ 4ab775bef, passed fast 1947/1947 and http 433/433 per the qa/STATUS.md digest of 2026-12-02; the merged-tree gate was queued, not finished, when this record was written. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the intake plan, code read at v0.15.5): the refusal was written at the bottom of the pane and the row showed nothing. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/mcp.oauth.test.js (110 assertions) and test/connectors-ui.test.js (177) exited 0 with no FAIL line. test/connector-dcr-refused.e2e.test.js is registered in the http gate and was not run by this lane.

## Sibling coverage

{
  "adapters": [
    {
      "target": "a vendor answering registration with 403 and a web page",
      "state": "covered",
      "test": "test/connector-dcr-refused.e2e.test.js",
      "scenario": "the refusal names the host and the code and never the page body",
      "gate": "http"
    },
    {
      "target": "registration error sanitizing",
      "state": "covered",
      "test": "test/mcp.oauth.test.js",
      "scenario": "the OAuth start error carries the sanitized refusal",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "the row's SIGN IN",
      "state": "covered",
      "test": "test/connectors-ui.test.js",
      "scenario": "the answer is shown on the failing row and a double-click starts one flow",
      "gate": "fast"
    }
  ],
  "displays": [
    {
      "target": "installed build on macOS",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    },
    {
      "target": "the real vendor",
      "state": "blocked",
      "reason": "The live vendor was not contacted; whether it supports this client at all is unknown."
    }
  ],
  "lifecycle": [
    {
      "target": "a later successful retry on the same row",
      "state": "blocked",
      "reason": "This lane did not confirm a test follows a refusal with a success on the same row."
    }
  ]
}
