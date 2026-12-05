---
fingerprint: 7f43bdba
slug: mac-wake-wire-test-resets-to-start-screen
title: Mac setup resets to the start screen while WAKE OVERSEER tests the wire
surface: onboarding
severity: P1
status: open
found: 2026-11-10
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/181
affected: v0.15.0; macOS Apple Silicon (aarch64 build); Claude sign-in as the brain
family: setup-wire-test
installer: unverified
recovery: unconfirmed
---

# Mac setup resets to the start screen while WAKE OVERSEER tests the wire

## Symptom

On the Overseer setup screen the reporter connects the brain with the Claude sign-in and presses WAKE OVERSEER. The screen shows the wire test line, then the window goes back to PRESS ANY KEY TO START with no error. It happens every time, so setup cannot finish.

## Repro

1. Fresh install of the v0.15.0 aarch64 build on an Apple Silicon Mac, Claude Code installed and signed in.
2. Create your Overseer, choose the Claude sign-in, press WAKE OVERSEER.
3. Reported result: the wire test line shows, then the start screen.
Not reproduced by this lane. The recovery path after a stopped page is pinned in test/webview-recovery-draft.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/181 (2026-11-10). The reporter's log summary: the page booted several times in one session while the station service kept running, and the service log held no wire-test error. Raw diagnostics are in the issue and are not copied here.

## Verdict

Open. Source change 7aa55b8c0 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.15.2). It changes what happens AFTER the page is stopped mid wire test: the setup choices come back on the connect step with a sentence saying the page was stopped, and startup.log records it. It does not explain why the page stopped on the reporter's Mac and does not make the wire test finish there. No cause is established for this report. The 11-30 intake lists this as partial, awaiting the Mac's termination evidence. On 2026-12-05 (Operation 1.0 candidate 2a8721dd2, Windows) test/webview-recovery-draft.test.js passed as part of the fast gate (1,961/1,961); that exercises the recovery-draft logic on Windows source ONLY. UNPROVEN on macOS Apple Silicon (no local Mac available). Not verified: any installed build, any Mac, the reporter's machine, or the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


