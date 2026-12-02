---
fingerprint: 1ffb8d63
slug: windows-native-typing-sendinput-failed
title: Windows keyboard typing by the computer-control tool fails with "SendInput failed"
surface: autonomy
severity: P2
status: fixed
found: 2026-11-19
lane: op10-register
fix: 2af334106
origin: customer
report: https://github.com/androoAGI/starnet/issues/196 (also item A2 of https://github.com/androoAGI/starnet/issues/189)
affected: v0.15.0; Windows x64; typing into Notepad and Krita
family: computer-movement
installer: unverified
recovery: unconfirmed
---

# Windows keyboard typing by the computer-control tool fails with "SendInput failed"

## Symptom

The built-in computer-control tool cannot type into a focused Windows application. The call fails with "SendInput failed" and no text appears.

## Repro

1. v0.15.0 on Windows x64.
2. Have an agent type text into a focused Notepad window with the computer-control tool.
3. Before the fix: SendInput failed, no text.
Pinned in test/win32desktop.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/196 (2026-11-19): the reporter measured the INPUT structure at 32 bytes where Windows x64 expects 40. The fix commit states the same.

## Verdict

Source fixed. Source change 2af334106 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.15.5). The union declares all three input kinds at native alignment (40 bytes on x64), and a failure now carries the Win32 error and the structure size. Typing into browser rich-text editors is a different tool and a different record. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (the issue and the fix commit): the union declared the keyboard input alone, 32 bytes on x64, so every keyboard event was refused. After: Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/win32desktop.test.js (60 assertions) exited 0 with no FAIL line. That test executes the real PowerShell dispatch with only the native screen and input calls replaced, so it does not prove a key reaches a real window.

## Sibling coverage

{
  "adapters": [
    {
      "target": "Windows x64 keyboard input",
      "state": "covered",
      "test": "test/win32desktop.test.js",
      "scenario": "the INPUT structure is the whole union and the dispatch builds and sends the events",
      "gate": "fast"
    },
    {
      "target": "macOS and Linux desktop input",
      "state": "not-applicable",
      "reason": "The report and the fix are Windows only; other platforms use a different driver."
    }
  ],
  "entrypoints": [
    {
      "target": "computer-control type action",
      "state": "covered",
      "test": "test/win32desktop.test.js",
      "scenario": "a type request runs the real PowerShell dispatch with native calls replaced",
      "gate": "fast"
    }
  ],
  "displays": [
    {
      "target": "a real focused Windows application",
      "state": "blocked",
      "reason": "No run on an installed v0.15.5 typed into Notepad or Krita; native input cannot be proven with the native call replaced."
    }
  ],
  "lifecycle": [
    {
      "target": "focus lost between keystrokes",
      "state": "blocked",
      "reason": "The intake notes focus detection is unproven; no test changes focus mid-typing."
    }
  ]
}
