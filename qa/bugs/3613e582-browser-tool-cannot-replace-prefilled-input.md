---
fingerprint: 3613e582
slug: browser-tool-cannot-replace-prefilled-input
title: The browser tool cannot clear or replace text already in an input
surface: autonomy
severity: P2
status: fixed
found: 2026-11-30
lane: agent/wave3-0155
fix: 28f2346e7
origin: customer
report: Customer email in the 2026-11-30 support intake (a prefilled input on a practice form page); sanitized, no mailbox link kept here; the same symptom in a rich editor is item A1 of https://github.com/androoAGI/starnet/issues/189
affected: v0.15.4; Windows (email). Windows, v0.13.x to v0.15.0, a video site's caption editor (issue). found is the intake date; the mail's own date is not recorded in the intake plan
family: browser-input
installer: unverified
recovery: unconfirmed
---

# The browser tool cannot clear or replace text already in an input

## Symptom

An agent types into a field that already holds text. The new text is added to the old text instead of replacing it, and the tool still answers "typed". Selecting everything and pressing Delete through the tool does nothing.

## Repro

1. A page with an input whose value is "old".
2. browser.type "new" into it.
3. Before the fix: the field reads "oldnew".
4. browser.press Control+A then Delete: no effect.
Pinned in test/browser-type-clear.e2e.test.js, test/browser-press-plan.test.js and test/browser-press-keys.e2e.test.js.

## Evidence

The 0.15.5 intake fix plan (11-30) confirms both halves from the code at v0.15.5 in sidecar/tools/builtin/browser.js: type clicks once and inserts at the caret, and press sent no key code or modifiers. Public issue https://github.com/androoAGI/starnet/issues/189 (item A1) reports the editor case with a character counter that did not change.

## Verdict

Source fixed. Source change 28f2346e7 is on local trunk feat/harness-backend only (merge 63a1b484a; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. browser.type gains an opt-in clear that replaces the field and every type reads the settled value back; a second change on local trunk, 53d7c1c83 (merge 6ad07de80), makes browser.press send real key events. The default typing behaviour is unchanged; press changes behaviour on purpose (Enter now submits forms). The candidate that carried it, agent/wave3-0155 @ 4ab775bef, passed fast 1947/1947 and http 433/433 per the qa/STATUS.md digest of 2026-12-02; the merged-tree gate was queued, not finished, when this record was written. The reporter's rich editor on the live site was not tested. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit and the intake plan, code read at v0.15.5): "new" typed into "old" gave "oldnew" and the call said typed. After: test/browser-type-clear.e2e.test.js drives real Chromium through the tool layer; it is registered in the http gate and was not run by this lane. Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/browser-press-plan.test.js (44 assertions) exited 0 with no FAIL line.

## Sibling coverage

{
  "adapters": [
    {
      "target": "input, textarea and contenteditable on real Chromium",
      "state": "covered",
      "test": "test/browser-type-clear.e2e.test.js",
      "scenario": "type with clear replaces a prefilled field and reads the value back",
      "gate": "http"
    },
    {
      "target": "a live site's rich editor",
      "state": "blocked",
      "reason": "The reported caption editor was not driven; the intake asks for a fixture first."
    }
  ],
  "entrypoints": [
    {
      "target": "browser.press",
      "state": "covered",
      "test": "test/browser-press-plan.test.js",
      "scenario": "a press is planned as real key events with key code, modifiers and chords",
      "gate": "fast"
    },
    {
      "target": "browser.press on real Chromium",
      "state": "covered",
      "test": "test/browser-press-keys.e2e.test.js",
      "scenario": "Enter, Tab, Escape, Control+A and arrows reach the page as real key events",
      "gate": "http"
    }
  ],
  "displays": [
    {
      "target": "installed build on Windows",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "a field that re-renders or detaches mid-type",
      "state": "blocked",
      "reason": "This lane did not confirm the e2e covers a rerender or a tab switch during typing."
    }
  ]
}
