---
fingerprint: aec67e36
slug: windows-shell-exec-refuses-installed-python
title: shell_exec refuses an installed Python on Windows as a program that may open a window
surface: safecell
severity: P2
status: open
found: 2026-11-12
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/184 (one emailed copy from the same reporter is in the 11-30 intake)
affected: v0.15.0; Windows 11; Python 3.14 per the reporter's interactive shell; agent started through the attached-station CLI
family: shell-native-command-proof
installer: unverified
recovery: unconfirmed
---

# shell_exec refuses an installed Python on Windows as a program that may open a window

## Symptom

An agent's shell_exec call that runs a local Python script is refused before Python starts: "refused [user-control]: this command runs a local program StarNet could not confirm is a console tool, so it may open a window on the user's desktop." Wrapping the call in cmd or powershell is refused too. The same Python runs in the reporter's own PowerShell.

## Repro

1. Windows 11, v0.15.0, Python 3.14 installed.
2. Have an agent call shell_exec with a plain python <script> command in a project folder.
3. Reported result: the user-control refusal above.
Not reproduced on the reporter's machine. The reporter states the path the worker resolved was never captured and asks that it not be assumed. The alias case is pinned in test/shell-command-resolution.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/184 (2026-11-12) with the refusal text. Run ids are in the issue and are not copied here.

## Verdict

Open. Two related changes shipped: 5236b02db (in tag v0.15.2 and later) follows a Python Install Manager alias on PATH to the console program it starts, and d4c9505dd (first in v0.15.5) judges every command of a line by the file it runs. Whether the reporter's worker resolved such an alias is not known, so neither is recorded as this report's fix. The intake asks for a retest that keeps the rule and file the refusal now names. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


