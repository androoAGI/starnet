---
fingerprint: 96e37a67
slug: group-comms-says-failed-direct-chat-works
title: A group COMMS chat says FAILED while a direct chat with the same agent works
surface: channels
severity: P2
status: open
found: 2026-11-30
lane: op10-register
fix:
origin: customer
report: Customer email in the 2026-11-30 support intake (group conversation fails, fresh one-to-one works); sanitized, no mailbox link kept here
affected: v0.15.4; platform not recorded in the intake plan. found is the intake date; the mail's own date is not recorded in the intake plan
family: run-lifecycle
installer: unverified
recovery: unconfirmed
---

# A group COMMS chat says FAILED while a direct chat with the same agent works

## Symptom

In a group conversation the reply ends as FAILED. The customer confirmed that a fresh one-to-one chat answers READY; whether the group recovered was not confirmed.

## Repro

Not reproduced: the group's provider, routing and history were not captured. Bringing crew into a chat is exercised in test/group-add.test.js; no test reproduces this failure.

## Evidence

The 11-30 support intake. It notes v0.15.5 now shows the group's error reason and asks for that reason from the original group.

## Verdict

Open, no code change tied to this report. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


