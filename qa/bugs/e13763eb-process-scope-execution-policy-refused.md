---
fingerprint: e13763eb
slug: process-scope-execution-policy-refused
title: A process-only Set-ExecutionPolicy is refused as a machine-state change
surface: safecell
severity: P2
status: fixed
found: 2026-10-27
lane: op10-register
fix: 13ca95bf4
origin: customer
report: https://github.com/androoAGI/starnet/issues/163
affected: v0.14.0; Windows; Full Access off
family: shell-native-command-proof
installer: unverified
recovery: unconfirmed
---

# A process-only Set-ExecutionPolicy is refused as a machine-state change

## Symptom

To validate a reviewed local PowerShell script, the reporter authorizes RemoteSigned for one PowerShell process only. The shell tool refuses the command as [machine-state] before validation runs, although no persistent policy change was asked for.

## Repro

1. Windows, Full Access off.
2. Have an agent run Set-ExecutionPolicy -Scope Process -ExecutionPolicy RemoteSigned followed by the script in the same process.
3. Before the fix: refused [machine-state].
Pinned in test/shell-local-program.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/163 (2026-10-27) with the exact refusal. File paths and hashes in the issue are not copied here. Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Source fixed. Source change 13ca95bf4 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.15.0). Set-ExecutionPolicy passes only in the plain process-scope shape; every other scope, abbreviation, variable or unknown parameter stays machine-state. The reporter's station was also halted by their own choice; that is unchanged and not part of this record. The issue was never answered. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the issue): the plain process-scope form was refused as machine-state. After: Run by the register lane on 2026-12-02 on trunk e856bc2dd: test/shell-local-program.test.js (601 assertions) exited 0 with no FAIL line. The fix commit carries no record of a red run on its parent; this lane did not re-run one.

## Sibling coverage

{
  "adapters": [
    {
      "target": "Windows PowerShell policy shapes",
      "state": "covered",
      "test": "test/shell-local-program.test.js",
      "scenario": "the plain process-scope form passes; other scopes and spellings stay refused",
      "gate": "fast"
    },
    {
      "target": "macOS and Linux shells",
      "state": "not-applicable",
      "reason": "The cmdlet exists only in PowerShell on Windows."
    }
  ],
  "entrypoints": [
    {
      "target": "verify.run and terminals",
      "state": "blocked",
      "reason": "This lane did not confirm the test drives the policy line through every shell entry point."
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
      "target": "restart",
      "state": "not-applicable",
      "reason": "The decision is made per command and keeps no state."
    }
  ]
}
