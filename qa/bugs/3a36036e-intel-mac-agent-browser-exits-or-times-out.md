---
fingerprint: 3a36036e
slug: intel-mac-agent-browser-exits-or-times-out
title: On Intel Macs the agent browser exits before automation attaches, or times out headless
surface: autonomy
severity: P2
status: open
found: 2026-11-30
lane: op10-register
fix:
origin: customer
report: Two customer emails in the 2026-11-30 support intake (browser exits before automation attaches; headless timeout); sanitized, no mailbox link kept here
affected: Intel Macs; builds and macOS versions not recorded in the intake plan. found is the intake date; the mail's own date is not recorded in the intake plan
family: browser-launch
installer: unverified
recovery: unconfirmed
---

# On Intel Macs the agent browser exits before automation attaches, or times out headless

## Symptom

On an Intel Mac the agent's browser starts and exits before the automation connects. A second Intel Mac customer reports the headless browser timing out.

## Repro

Not reproduced: no Intel Mac run of the browser tool is recorded. The launch code is in sidecar/tools/builtin/browser.js (it writes the browser.launch-retry log line the plan asks for).

## Evidence

The 0.15.5 intake fix plan (11-30) lists two hypotheses (the downloaded browser needing a newer macOS; a cold start longer than the launch budget) and asks for the launch-retry log line, the macOS version and the binary before any code.

## Verdict

Open, no code change. The plan is explicit that a fix now would be a guess. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


