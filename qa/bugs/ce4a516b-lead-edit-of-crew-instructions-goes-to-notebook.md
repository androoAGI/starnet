---
fingerprint: ce4a516b
slug: lead-edit-of-crew-instructions-goes-to-notebook
title: Asking the lead to change a summoned agent's instructions writes a notebook entry instead
surface: autonomy
severity: P2
status: fixed
found: 2026-09-21
lane: op10-register
fix: bf987bdf4
origin: customer
report: https://github.com/androoAGI/starnet/issues/28
affected: Windows; "latest" on 2026-09-21 (reporter's word); a later comment tests a line started from a Telegram bot
family: crew-configuration
installer: unverified
recovery: unconfirmed
---

# Asking the lead to change a summoned agent's instructions writes a notebook entry instead

## Symptom

The lead summons a crew member with instructions. Asked afterwards to change that agent's purpose, the lead writes a notebook entry and the agent's instructions stay as they were. In a later comment the reporter adds that a Telegram message to the agent on a line's first bay makes that agent delegate instead of sending the job down the line.

## Repro

1. Have the lead summon a crew member with a purpose.
2. Ask the lead in chat to change that purpose.
3. Before the fix: a notebook entry is written; the crew member's dossier is unchanged.
Pinned in test/agent-config.test.js. The Telegram half is pinned in test/workflow-stage-truth.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/28 (2026-09-21) and its comments. The owner answered on 2026-10-12 that the dossier edit landed in 0.12.5 and line building from chat in 0.13.0, and that the Telegram behaviour was not confirmed fixed and filing files into a cloud drive was not built. Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Source fixed for the instruction edit. Source change bf987bdf4 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.12.5). The lead's edit of a crew member's instructions from chat is saved to that agent. The comment's Telegram half has its own shipped change, c5b86d2f3 (only a stage with a next bay is told not to dispatch the line; in tag v0.15.0 and later), and the reporter was asked to confirm it and has not. Filing in-between files into a cloud drive is a feature request, not part of this record. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the issue): the lead answered a request to change a crew member's purpose with a notebook entry. After: Run by the register lane on 2026-12-02 on trunk e856bc2dd: test/agent-config.test.js and test/station-tools.test.js (80 assertions) exited 0 with no FAIL line. The fix commit carries no description of a red run; this lane did not re-run the test against the parent commit.

## Sibling coverage

{
  "adapters": [
    {
      "target": "providers",
      "state": "not-applicable",
      "reason": "The edit is a station tool; it does not depend on the provider."
    }
  ],
  "entrypoints": [
    {
      "target": "the lead editing a crew member from chat",
      "state": "covered",
      "test": "test/agent-config.test.js",
      "scenario": "an edit of a worker's purpose replaces the saved text and is read back",
      "gate": "fast"
    },
    {
      "target": "a line started from a Telegram bot",
      "state": "covered",
      "test": "test/workflow-stage-truth.test.js",
      "scenario": "a stage with a next bay is not told to dispatch its own line",
      "gate": "fast"
    }
  ],
  "displays": [
    {
      "target": "installed build on Windows",
      "state": "blocked",
      "reason": "No installed build containing this change was driven through the reported steps; the installer field stays unverified."
    }
  ],
  "lifecycle": [
    {
      "target": "the edited instructions after a station restart",
      "state": "blocked",
      "reason": "This lane did not confirm a test restarts the station and reads the edited purpose again."
    }
  ]
}
