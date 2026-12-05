---
fingerprint: 71769532
slug: trusted-project-console-exe-refused-as-gui
title: A console program inside a trusted project is refused as a GUI program because it is spelled .exe
surface: safecell
severity: P2
status: fixed
found: 2026-10-28
lane: op10-register
fix: 13ca95bf4
origin: customer
report: https://github.com/androoAGI/starnet/issues/167
affected: v0.14.1; Windows; trusted-project profile with the project folder approved
family: shell-native-command-proof
installer: unverified
recovery: unconfirmed
---

# A console program inside a trusted project is refused as a GUI program because it is spelled .exe

## Symptom

An agent runs a project-local Python interpreter by its relative .exe path. The shell tool refuses before Python starts: "refused [user-control]: this command launches a GUI/native runtime on the user's interactive desktop". No approval or path grant changes it.

## Repro

1. Windows, trusted project with a local console Python.
2. Run the interpreter by its relative .exe path with --version.
3. Before the fix: the GUI/native refusal, whatever the arguments.
Pinned in test/shell-local-program.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/167 (2026-10-28) with the refusal and the reporter's reading of the rule in sidecar/tools/builtin/shell.js. The fix commit states the same: every head spelled x.exe was read as a GUI runtime. Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Source fixed. Source change 13ca95bf4 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.15.0). On a local Windows shell the file answers: a console-subsystem program runs under the same floors as its bare spelling, a GUI one is refused, and anything unproven stays refused with a refusal that says so. A follow-up, 621e2ded8 (also in v0.15.0 and later), removes wrappers as a way to vouch for a local program, so cmd /c and powershell -c in front of a local .exe stay refused. A later reported refusal of an installed Python is its own record (aec67e36). Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the fix commit): git.exe status and powershell.exe -File a.ps1 were refused while the same commands without .exe ran. After: Run by the register lane on 2026-12-02 on trunk e856bc2dd: test/shell-local-program.test.js (601 assertions) exited 0 with no FAIL line.

## Sibling coverage

{
  "adapters": [
    {
      "target": "console, GUI and unproven local programs on Windows",
      "state": "covered",
      "test": "test/shell-local-program.test.js",
      "scenario": "a local program is judged by its PE header, not by its spelling",
      "gate": "fast"
    },
    {
      "target": "macOS and Linux",
      "state": "not-applicable",
      "reason": "The PE-header rule applies to a local Windows shell only."
    }
  ],
  "entrypoints": [
    {
      "target": "a program reached through cmd or powershell wrappers",
      "state": "covered",
      "test": "test/shell-local-program.test.js",
      "scenario": "no wrapper vouches for a local program; the refusal says to run it directly",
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
      "target": "restart",
      "state": "not-applicable",
      "reason": "The decision is made per command and keeps no state."
    }
  ]
}
