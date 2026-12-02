---
fingerprint: 648fe7cb
slug: mac-0133-save-cache-local-restore-failed
title: Mac v0.13.3 station is stuck on STATION DATA UNREACHABLE with SAVE-CACHE / LOCAL RESTORE FAILED
surface: sessions
severity: P1
status: open
found: 2026-11-24
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/201
affected: v0.13.3; macOS Apple Silicon; 22 agents; Codex provider
family: save-lifecycle
installer: unverified
recovery: unconfirmed
---

# Mac v0.13.3 station is stuck on STATION DATA UNREACHABLE with SAVE-CACHE / LOCAL RESTORE FAILED

## Symptom

The desktop app has been unusable for about two weeks: STATION DATA UNREACHABLE, recovery code SAVE-CACHE / LOCAL RESTORE FAILED, and more than fifteen thousand automatic recovery attempts. Restarting the station service and quitting and reopening did not help. Diagnostics still see the 22 agents and the workspace folder.

## Repro

1. A 22-agent station on v0.13.3, Apple Silicon.
2. Open the app.
3. Reported result: the unreachable screen with SAVE-CACHE / LOCAL RESTORE FAILED.
Not reproduced on a v0.13.3 station of that size. A full browser cache is pinned in test/save-quota-writethrough.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/201 (2026-11-24) with a screenshot and a diagnostics summary in two comments.

## Verdict

Open. A related source change, e94a205e3 (a full browser cache no longer keeps station edits from the station file; in tag v0.13.5 and later), shipped before this report and the reporter is still on v0.13.3. The project's support rule for SAVE-CACHE below v0.13.5 is to install the newer build over the top and never start fresh. Whether that upgrade reopens this station with its roster, assignments and histories is not verified: the intake asks for the upgrade to be run on a backed-up v0.13.3 fixture of the reported scale first. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


