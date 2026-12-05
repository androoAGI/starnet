---
fingerprint: 9486a13e
slug: first-task-panel-blocks-existing-chats
title: An existing station opens on "Your first task" / GET ACQUAINTED and its chats cannot be reached
surface: onboarding
severity: P1
status: fixed
found: 2026-10-26
lane: op10-register
fix: c1aa78c1a
origin: customer
report: https://github.com/androoAGI/starnet/issues/158 (the original report, two later comments by a second customer, and that customer's two emails in the 11-30 intake: one 12-agent incident)
affected: v0.14.0 Windows x64 (original report); v0.15.4 macOS Apple Silicon, 12 agents (second customer, 2026-11-22)
family: onboarding-gate
installer: unverified
recovery: unconfirmed
---

# An existing station opens on "Your first task" / GET ACQUAINTED and its chats cannot be reached

## Symptom

Selecting an existing session moves the camera to the agent, but the right panel stays on "Your first task" and the conversation does not open. The second customer's station shows GET ACQUAINTED on every launch although both questions were answered; "Your First Task" then shows no usable message box, and the CLI says Overseer setup is unfinished.

## Repro

1. A station whose lead is not marked onboarded opens into GET ACQUAINTED.
2. Click a crew member's session while the questions are up, then answer.
3. Before the fix: the answers and the onboarded mark go to that crew member, the lead stays not onboarded, and every relaunch opens GET ACQUAINTED again.
Pinned in test/onboarding-met-agent.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/158 (2026-10-26) and its comments of 2026-11-22. The fix commit records a live reproduction and proof script.

## Verdict

Source fixed for the repeating GET ACQUAINTED. Source change c1aa78c1a is an ancestor of the public v0.15.5 tag (first tag containing it: v0.15.5). The setup questions write to the agent being met. Earlier changes for the original Windows report, 86aaacc79 and d9a51a1be (the first-task hand-off yields to the Commander; both in tag v0.14.2 and later), shipped before the second customer still saw the panel on v0.15.4. Still unexplained: the second customer's "no usable message box" on Your First Task has not been reproduced and no fix names it. The allowance message in the original report was handled separately by 85ea35abf. Nobody has retested on v0.15.5. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit, reproduced live): answers given while a crew member's session had focus were written to that crew member, so the lead was saved not onboarded and every relaunch reopened GET ACQUAINTED. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/onboarding-met-agent.test.js (15 assertions) exited 0 with no FAIL line.

## Sibling coverage

{
  "adapters": [
    {
      "target": "providers",
      "state": "not-applicable",
      "reason": "The gate is the same for every provider; the two reporters used different ones."
    }
  ],
  "entrypoints": [
    {
      "target": "awakening and deferred interview",
      "state": "covered",
      "test": "test/onboarding-met-agent.test.js",
      "scenario": "every write names the agent being met, not the one on the line",
      "gate": "fast"
    },
    {
      "target": "CLI onboarding check",
      "state": "blocked",
      "reason": "The CLI reads the lead's onboarded mark truthfully; no test drives the CLI after the fix."
    }
  ],
  "displays": [
    {
      "target": "Your First Task with no message box",
      "state": "blocked",
      "reason": "Reported by the second customer; not reproduced and not covered by any test."
    },
    {
      "target": "installed build on macOS Apple Silicon",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "answer, switch chats, relaunch on a real station",
      "state": "blocked",
      "reason": "The hand-off asks for exactly this retest on a copy of the affected station; it has not been run."
    }
  ]
}
