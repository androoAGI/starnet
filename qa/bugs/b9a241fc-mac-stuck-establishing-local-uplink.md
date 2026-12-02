---
fingerprint: b9a241fc
slug: mac-stuck-establishing-local-uplink
title: macOS v0.15.4 stays on ESTABLISHING LOCAL UPLINK and the CLI cannot save a provider
surface: release
severity: P1
status: open
found: 2026-11-26
lane: agent/uplink-watchdog-1128
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/203
affected: v0.15.4, official notarized arm64 app; macOS on Apple Silicon M1; existing 33-agent station
family: boot-integrity
installer: unverified
recovery: unconfirmed
---

# macOS v0.15.4 stays on ESTABLISHING LOCAL UPLINK and the CLI cannot save a provider

## Symptom

The desktop stays on ESTABLISHING LOCAL UPLINK indefinitely with an existing station. The bundled CLI attaches and shows the roster, but /connect answers "not saved: StarNet keeps keys in your OS keychain and its window is not loaded - open StarNet, then try again." A restart, a cache refresh and a reinstall of the same build did not change it.

## Repro

1. v0.15.4 on an M1 Mac with an existing 33-agent station.
2. Open StarNet: it stays on the uplink line.
3. In the CLI run /connect and choose a provider: not saved.
Not reproduced on a station of that size. The intake plan records a probe of four injected cases (hang, answer, stall, throw) by the fix lane on 11-28; the tests are test/harness-key-status.test.js, test/startup-watch.test.js, test/start-feed.test.js and test/cli-connect-start-screen.e2e.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/203 (2026-11-26): the local service answers, 283 of 283 station scripts ran, and the reporter notes WebKit connection failures in the system log without claiming they are the cause.

## Verdict

Open; built, waiting on the reporter's evidence. Three source changes are on local trunk feat/harness-backend only (merge a244e1554 of agent/uplink-watchdog-1128, trunk read at 7c6f9dfb0, not pushed, in no release): f92eabc1a (startup never waits on the keychain's spare-key read), 3f01dbfa7 (a startup that throws or stalls says so on screen and in startup.log) and c4f179e54 (the CLI's /connect reaches a window still on a start screen). The fix plan is explicit that the keychain is NOT this reporter's proven cause, so none of the three is recorded as the fix. With them a stall would name its step instead of waiting forever. No cause is established for this report. Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/harness-key-status.test.js, test/startup-watch.test.js and test/start-feed.test.js exited 0 with no FAIL line. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


