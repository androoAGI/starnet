---
fingerprint: 0312da16
slug: browser-station-freezes-on-load-long-chat
title: The browser station freezes for 20 s or more on load with a long conversation, and the link light flaps to LINK DOWN
surface: world
severity: P2
status: open
found: 2026-11-17
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/194
affected: v0.15.0 (source 71e207b); Windows 11 host; seen in a phone browser over a private network and in a clean headless Chromium on the host
family: response-latency
installer: unverified
recovery: unconfirmed
---

# The browser station freezes for 20 s or more on load with a long conversation, and the link light flaps to LINK DOWN

## Symptom

Opening the station in a browser shows CONNECTING for about 25 seconds, then on and off "station unreachable" / LINK DOWN that recovers a few seconds later. The reporter measured a 23 second main-thread freeze with a long session focused, and 35 to 37 seconds for a large station with the CPU slowed to phone speed.

## Repro

1. Focus a long session (the reporter: about 200 rows; the intake says 481 for the long replay).
2. Open the browser station in a clean profile.
3. Record long tasks for the first 30 seconds.
Not reproduced by this lane. The reporter names frontend/app/chat.js (autoscroll during history replay), frontend/app/stationbake.js (the cold bake in one frame) and frontend/app/world.js (the link-stale timer) from their own profile.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/194 (2026-11-17) with the reporter's long-task and CPU profile numbers and two follow-up comments. The 11-30 intake hand-off says v0.15.5 improved cold-start unresponsiveness in the release fixture (about 10.6 s to about 8 s) and that its 200-row replay did not reproduce the long freeze.

## Verdict

Open. The reporter's profile is their measurement; the project rule is to profile the real station before a performance fix, and no profile of ours has reproduced the 20 second freeze. This lane did not identify the v0.15.5 commit behind the hand-off's cold-start figure. The LINK DOWN reading while the socket is open is a separate half that no change addresses. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


