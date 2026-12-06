---
fingerprint: 8fd78290
slug: wake-bytestring-error-on-typographic-key
title: Setup resets at Wake with a "ByteString" error when the pasted key holds a typographic character
surface: onboarding
severity: P2
status: fixed
found: 2026-11-30
lane: agent/wave3-0155
fix: 135d5ffbd
origin: customer
report: Customer email in the 2026-11-30 support intake (setup resets at the Anthropic Wake step); sanitized, no mailbox link kept here
affected: v0.15.3; macOS. found is the intake date; the mail's own date is not recorded in the intake plan
family: genesis-provider-credential-selection
installer: unverified
recovery: unconfirmed
---

# Setup resets at Wake with a "ByteString" error when the pasted key holds a typographic character

## Symptom

At the Wake step with an Anthropic key, the app shows a raw "ByteString" error and the setup goes back to the start with every choice gone. The key had been pasted with a typographic character in it.

## Repro

1. Paste a key that contains a character above code 255 (for example a curly quote) at Wake.
2. Press Wake.
3. Before the fix: the network layer's raw error reaches the screen; a page reload during the check loses the setup.
Pinned in test/provider-key-check.test.js, test/wake-key-check-copy.test.js and test/webview-recovery-draft.test.js.

## Evidence

The 0.15.5 intake fix plan (11-30) confirms from the code at v0.15.5 that no layer refused such a character and that the Wake draft was saved only after the key check. It labels the "reset" itself a hypothesis (a page reload).

## Verdict

Source fixed for the error and for the lost setup. Source change 135d5ffbd is on local trunk feat/harness-backend only (merge fe3e92c75; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. A key with a character no HTTP header can carry is refused before any call and the message names the character and its position; Wake keeps its setup from the attempt's first wait. A follow-up in the same merge, 617e72301, lets a key an older build saved still load. What reloaded the reporter's page is not established. The candidate that carried it, agent/wave3-0155 @ 4ab775bef, passed fast 1947/1947 and http 433/433 per the qa/STATUS.md digest of 2026-12-02; the merged-tree gate was queued, not finished, when this record was written. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the intake plan, code read at v0.15.5): the raw ByteString TypeError reached the screen and a reload during the check lost every choice. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/provider-key-check.test.js (102 assertions), test/wake-key-check-copy.test.js (11) and test/webview-recovery-draft.test.js (112) exited 0 with no FAIL line.

## Sibling coverage

{
  "adapters": [
    {
      "target": "Anthropic and custom provider key checks",
      "state": "covered",
      "test": "test/provider-key-check.test.js",
      "scenario": "a key no header can carry is refused with the character and its position before any network call",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "WAKE on first run",
      "state": "covered",
      "test": "test/wake-key-check-copy.test.js",
      "scenario": "what a first-time user reads when the key check fails",
      "gate": "fast"
    },
    {
      "target": "station key check route",
      "state": "covered",
      "test": "test/provider-validate-rejected.http.test.js",
      "scenario": "the station refuses the key on its own check route",
      "gate": "http"
    }
  ],
  "displays": [
    {
      "target": "installed build on macOS",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "page reload during the check",
      "state": "covered",
      "test": "test/webview-recovery-draft.test.js",
      "scenario": "the setup survives a stopped page in both app trees",
      "gate": "fast"
    }
  ]
}
