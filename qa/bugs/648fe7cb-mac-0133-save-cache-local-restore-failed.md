---
fingerprint: 648fe7cb
slug: mac-0133-save-cache-local-restore-failed
title: Mac v0.13.3 station is stuck on STATION DATA UNREACHABLE with SAVE-CACHE / LOCAL RESTORE FAILED
surface: sessions
severity: P1
status: fixed
found: 2026-11-24
lane: op10-state-ssot
fix: f1668c419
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

Source fixed for the browser localStorage quota read-back path on local trunk feat/harness-backend only (f1668c419, merge 5cbc65745, landed inside Operation 1.0 candidate fast-forward 2a8721dd2, digest 22443a723; NOT pushed, in no public release). Builds on earlier e94a205e3 (in v0.13.5+) by closing the remaining CloudSave.reconcile SAVE-CACHE / LOCAL RESTORE FAILED read-back hole so an authoritative sidecar save resumes in memory when localStorage.setItem throws QuotaExceededError, plus reclaiming dead journals before setItem. Reproduced live on Windows (2026-12-05) against the real v0.13.3 sidecar with a 22-agent station under QuotaExceededError: v0.13.3 returned unknownSentinel reason="cache" (0/22 agents); booting candidate f3d08a0d2 directly over that untouched v0.13.3 workspace restored all 22/22 agents, roster, history, and 2 routines with no SAVE-CACHE lock and no narrowed reach (0 failures). Also verified via test/upgrade/scenarios/station-22-agents.js across v0.15.0, v0.15.4, and v0.15.5. UNPROVEN on macOS Apple Silicon (no local Mac), any installed build, or the reporter's actual save file (if an unrelated WebKit storage corruption is involved on that Mac, that is not ruled out). installer stays unverified and recovery unconfirmed.

## Regression

Before: seeding a 22-agent station on real v0.13.3 and running CloudSave.reconcile(Save.load()) with localStorage throwing QuotaExceededError returned unknown=true, reason="cache", count=0/22 (SAVE-CACHE lock). After: booting candidate f3d08a0d2 over that exact v0.13.3 workspace returned unknown=false, count=22/22 with history, roster, and routines intact; pinned in test/state-ssot-quota.test.js (fast), test/save-quota-writethrough.test.js (fast), and test/upgrade/scenarios/station-22-agents.js (test:upgrade). Full gates on 2a8721dd2 passed on Windows: fast 1,961/1,961 and http 441/441.

## Sibling coverage

{
  "adapters": [
    {
      "target": "CloudSave quota fallback and dead-journal reclaim",
      "state": "covered",
      "test": "test/state-ssot-quota.test.js",
      "scenario": "resumes authoritative sidecar save in memory when localStorage throws QuotaExceededError and reclaims dead journals before setItem",
      "gate": "fast"
    },
    {
      "target": "write-through persistence when browser cache is full",
      "state": "covered",
      "test": "test/save-quota-writethrough.test.js",
      "scenario": "station edits reach the sidecar save file even under a full browser cache",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "22-agent upgrade from v0.13.3 and v0.15.x over live sidecar HTTP routes",
      "state": "blocked",
      "reason": "Exercised in test:upgrade (v0.15.0/v0.15.4/v0.15.5 via test/upgrade/scenarios/station-22-agents.js) and a live v0.13.3->candidate harness run on Windows; not inside fast.list/http.list because it spawns prior release tags."
    }
  ],
  "displays": [
    {
      "target": "macOS Apple Silicon WebKit installed desktop window",
      "state": "blocked",
      "reason": "No local Mac available; unproven on an installed macOS Apple Silicon app bundle and WebKit storage engine."
    }
  ],
  "lifecycle": [
    {
      "target": "reporter's actual v0.13.3 22-agent station upgrade and post-upgrade recovery",
      "state": "blocked",
      "reason": "Reporter's own save file was not tested and no installed build has been shipped or retested; installer stays unverified and recovery unconfirmed."
    }
  ]
}


