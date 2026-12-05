---
fingerprint: b1cf5cd6
slug: linux-station-render-fault-in-hull-bake
title: Linux v0.14.2: the station view shows RENDER FAULT and never draws (TypeError in bakeHullExtrusion)
surface: world
severity: P2
status: fixed
found: 2026-11-02
lane: op10-register
fix: fd2f2c0c4
origin: customer
report: https://github.com/androoAGI/starnet/issues/174
affected: v0.14.2; Linux, run from source in a browser
family: render-fault
installer: unverified
recovery: unconfirmed
---

# Linux v0.14.2: the station view shows RENDER FAULT and never draws (TypeError in bakeHullExtrusion)

## Symptom

After updating to v0.14.2 the station view shows "RENDER FAULT the station render loop is faulting - reload if this persists". The browser console shows a TypeError reading an undefined index inside bakeHullExtrusion in the station bake. Reloading, restarting and clearing the browser cache do not help.

## Repro

1. v0.14.2 on Linux, open the station in a browser.
2. Reported result: the render fault on every frame.
Not reproduced on the reporter's machine. The fix lane injected an invalid ownership read-back at the canvas boundary; pinned in test/stationbake.readback.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/174 (2026-11-02) with the console stack through frontend/app/stationbake.js. The service log excerpt in the issue shows a normal boot.

## Verdict

Source fixed for the fault the stack shows. Source change fd2f2c0c4 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.15.0). The hull pass now rejects an ownership read-back that names no real footprint and falls back to the paint without read-back, instead of indexing with it. The intake hand-off lists this as a tagged source repair with the original station still to be verified on its Linux build. Why the reporter's browser returned such a read-back is not established. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the issue's console stack): the hull bake indexed with an ownership id the canvas read-back returned and threw on every frame. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/stationbake.readback.test.js exited 0 with no FAIL line. Its own summary line: both renderers and both bake routes survive invalid ids and recover. It verifies fault handling and drawing, not pixel fidelity of the fallback.

## Sibling coverage

{
  "adapters": [
    {
      "target": "both renderers",
      "state": "covered",
      "test": "test/stationbake.readback.test.js",
      "scenario": "an altered canvas read-back injected at the canvas boundary; the bake survives and draws",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "full bake and incremental bake",
      "state": "covered",
      "test": "test/stationbake.readback.test.js",
      "scenario": "both public bake routes exercised with invalid ownership ids",
      "gate": "fast"
    }
  ],
  "displays": [
    {
      "target": "the reporter's Linux browser and GPU",
      "state": "blocked",
      "reason": "The affected machine was never retested; Linux has no official installer in the public release."
    }
  ],
  "lifecycle": [
    {
      "target": "the next bake after a rejected read-back",
      "state": "covered",
      "test": "test/stationbake.readback.test.js",
      "scenario": "a later bake tries ownership again and recovers",
      "gate": "fast"
    }
  ]
}
