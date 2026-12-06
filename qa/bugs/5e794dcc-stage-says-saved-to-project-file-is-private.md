---
fingerprint: 5e794dcc
slug: stage-says-saved-to-project-file-is-private
title: A line stage reports a file saved in the project folder, but it is in a private workspace nobody else can read
surface: autonomy
severity: P2
status: fixed
found: 2026-10-08
lane: op10-register
fix: 07d595a54
origin: customer
report: A customer's comment on https://github.com/androoAGI/starnet/issues/81 (the issue itself asks how departments should report to an Overseer and is a question, not this record)
affected: v0.13.1; Windows; a workflow told to save into a trusted project folder
family: crew-handoff
installer: unverified
recovery: unconfirmed
---

# A line stage reports a file saved in the project folder, but it is in a private workspace nobody else can read

## Symptom

A workflow is told to save its output in a trusted project folder. It reports the file saved under project/reports, but the file is not in the trusted folder and the reporter cannot find it. The Overseer cannot open it either, in Away Work or in normal COMMS.

## Repro

1. A line whose stage has no WORKING FOLDER set.
2. Tell it to save a report to a relative project path.
3. Before the fix: the stage's reply says the file was saved to the project path while the file sits in the stage's private workspace.
Pinned in test/workflow-stage-truth.test.js.

## Evidence

Public comment on https://github.com/androoAGI/starnet/issues/81 (2026-10-08). The fix commit names the issue and states the mechanism: a stage's report can name a project path while the file is in its private workspace. Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Source fixed for the false location. Source change 07d595a54 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.15.0). A folderless stage's run ends with a host note built from what its tools really wrote, naming where the files are. An earlier change, 496373988 (in tag v0.13.2 and later), tells such a stage that relative paths save to its private workspace. Reading another agent's finished file is a separate report (record 38d62089, fixed on local trunk only). The architecture question in the issue body is listed with the questions. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit): a stage could report "saved to project/reports/x.md" with the file in its private workspace, and only the model was told. After: Run by the register lane on 2026-12-02 on trunk e856bc2dd: test/workflow-stage-truth.test.js (40 assertions) exited 0 with no FAIL line.

## Sibling coverage

{
  "adapters": [
    {
      "target": "a line stage with no working folder",
      "state": "covered",
      "test": "test/workflow-stage-truth.test.js",
      "scenario": "the run ends with a host note saying the files are in a private workspace and how to keep them in a project",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "Away Work and COMMS reads by the Overseer",
      "state": "blocked",
      "reason": "The Overseer's read of the stage's file is the hand-off report, not this one; no test here drives it."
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
      "target": "the next bay on the line",
      "state": "covered",
      "test": "test/workflow-stage-truth.test.js",
      "scenario": "the host note is stripped from every hop and from the outbox record",
      "gate": "fast"
    }
  ]
}
