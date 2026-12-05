---
fingerprint: 8d056f9d
slug: placed-console-still-reads-needs-prop
title: A placed Console still reads NEEDS PROP for Task Delegation ("No computer in this agent's workspace")
surface: world
severity: P2
status: open
found: 2026-11-17
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/192 (one emailed copy in the 11-30 intake)
affected: macOS, version and processor not captured by the reporter; browser view of a local station; CHECK WITH ME profile
family: capability-projection
installer: unverified
recovery: unconfirmed
---

# A placed Console still reads NEEDS PROP for Task Delegation ("No computer in this agent's workspace")

## Symptom

The reporter gives an agent a Console (and tries Console L) in its room; the Console shows as hosted by that agent. Connect > Abilities > Tools still shows Available 0, Need a Prop 8, Task Delegation NEEDS PROP, and "No computer in this agent's workspace".

## Repro

1. Existing multi-agent station on macOS.
2. Assign a 2x1 Console to the agent in its room, save, refresh access.
3. Open Connect > Abilities > Tools.
4. Reported result: NEEDS PROP rows as above.
Not reproduced. The 11-30 intake plan states that the code at v0.15.5 cannot produce NEEDS PROP for Task Delegation and that the reporter's build is unknown. The reworded rows are pinned in test/toolsets-room-words.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/192 (2026-11-17), text only, no build and no screenshot of the rows.

## Verdict

Open. Source change fd5495b2b is on local trunk feat/harness-backend only (merge 574356d31; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. It changes words only: a NEEDS PROP row names the room and the workstation, and Task Delegation never reads NEEDS PROP or offers PLACE ONE. Why the reporter's agent showed zero available tools is not established; their build was never captured. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


