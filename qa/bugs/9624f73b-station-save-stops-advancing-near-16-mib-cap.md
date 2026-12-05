---
fingerprint: 9624f73b
slug: station-save-stops-advancing-near-16-mib-cap
title: The main station save stops advancing just under the 16 MiB save cap
surface: sessions
severity: P1
status: fixed
found: 2026-12-01
lane: op10-p1-fixes
fix: 7bb9f6c14
origin: customer
report: https://github.com/androoAGI/starnet/issues/207
affected: v0.15.4; Windows
family: save-lifecycle
installer: unverified
recovery: unconfirmed
---

# The main station save stops advancing just under the 16 MiB save cap

## Symptom

The reporter's main station save is 558 bytes under the 16 MiB cap. Run logs keep updating but the main save has not advanced. They have backed it up and ask whether there is a supported way to pack older sessions without losing chats or editing the live save by hand.

## Repro

1. A busy station on v0.15.4 whose saved document has grown to just under 16 MiB.
2. Keep working.
3. Reported result: the main save no longer advances.
Not reproduced by this lane. The cap is the save route's limit in sidecar/index.js; history packing is exercised in test/packed-history.writers.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/207 (2026-12-01), written in character, with no diagnostics pasted. It is the newest report in this intake and has no answer.

## Verdict

Source fixed on local trunk feat/harness-backend only (merge 7bb9f6c14 of agent/save-cap-207 @ dff270b00, carrying 884a77953, b213b73e1, e2cf4ecb8, and dff270b00; landed on trunk inside Operation 1.0 candidate fast-forward 2a8721dd2, digest 22443a723; NOT pushed, in no public release). A save payload over the 16 MiB cap is now packed server-side by the station from its own transcript (sidecar/save-pack.js) and accepted when the packed document fits; the page proves its own rows once a save hits the cap and reports aloud when a save cannot land. Full gates on 2a8721dd2 passed on Windows: fast 1,961/1,961 (2026-12-05T102634Z-op10-candidate-fast.log) and http 441/441 (2026-12-05T104414Z-op10-candidate-http.log). Not verified: any installed Windows build, the reporter's actual save file, or the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before: a station save crossing the 16 MiB cap on POST /api/save was rejected without server-side transcript packing, stopping the main save from advancing while run logs kept growing. After: verified green in full gates on local trunk 2a8721dd2 (Windows) via test/save-pack.test.js (fast), test/cloudsave-refusal.test.js (fast), test/history-seal.sweep.test.js (fast), and test/save-over-cap.http.test.js (http).

## Sibling coverage

{
  "adapters": [
    {
      "target": "server-side save packing from station transcript (sidecar/save-pack.js)",
      "state": "covered",
      "test": "test/save-pack.test.js",
      "scenario": "packs over-cap saves from sealed transcript history using injected host clock and refuses safely when still over limit",
      "gate": "fast"
    },
    {
      "target": "history sealing sweep across workstreams",
      "state": "covered",
      "test": "test/history-seal.sweep.test.js",
      "scenario": "sealed rows stay consistent with packed history without dropping user turns",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "POST /api/save over the 16 MiB cap on a live sidecar",
      "state": "covered",
      "test": "test/save-over-cap.http.test.js",
      "scenario": "accepts an over-cap save after server-side transcript packing when it fits, and refuses loudly when it still exceeds the cap",
      "gate": "http"
    }
  ],
  "displays": [
    {
      "target": "CloudSave refusal and save-pressure alerts in browser page",
      "state": "covered",
      "test": "test/cloudsave-refusal.test.js",
      "scenario": "proves rows after hitting cap and surfaces explicit refusal state instead of failing silently",
      "gate": "fast"
    }
  ],
  "lifecycle": [
    {
      "target": "installed Windows build against reporter's ~16 MiB station save",
      "state": "blocked",
      "reason": "Not yet run on a packaged Windows installer or the reporter's actual save file; installer stays unverified and recovery unconfirmed."
    }
  ]
}


