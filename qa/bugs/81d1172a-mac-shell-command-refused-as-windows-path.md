---
fingerprint: 81d1172a
slug: mac-shell-command-refused-as-windows-path
title: An ordinary shell command is refused on a Mac as if its text were a Windows path
surface: safecell
severity: P2
status: open
found: 2026-11-30
lane: op10-register
fix:
origin: customer
report: Customer email in the 2026-11-30 support intake (harmless shell request refused on macOS); sanitized, no mailbox link kept here
affected: macOS; build not recorded in the intake plan. found is the intake date; the mail's own date is not recorded in the intake plan
family: shell-native-command-proof
installer: unverified
recovery: unconfirmed
---

# An ordinary shell command is refused on a Mac as if its text were a Windows path

## Symptom

A harmless shell request on a Mac is refused by the path guard. The intake describes it as a here-document whose text was read as a Windows path.

## Repro

Not reproduced with the customer's command, which this lane has not seen. The class is pinned in test/shell-posix-escapes.test.js and test/shell-posix-one-line.test.js.

## Evidence

The 11-30 support intake lists it among shipped fixes that need the customer's retest: retry the redacted request on a real Mac and check that real out-of-scope paths are still refused.

## Verdict

Open until the customer's command is matched to a change. Related changes shipped in v0.15.5: 9a1e2c63b (a backslash escape in a POSIX shell is not refused as a Windows path) and 45c0bb7a5 (a here-document's body is data; an ordinary one-line command runs again on Mac and Linux). Which, if either, covers the customer's request cannot be said without the request. Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/shell-posix-escapes.test.js and test/shell-posix-one-line.test.js exited 0 with no FAIL line. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


