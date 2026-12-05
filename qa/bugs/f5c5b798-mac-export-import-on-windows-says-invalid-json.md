---
fingerprint: f5c5b798
slug: mac-export-import-on-windows-says-invalid-json
title: Importing a Mac station export on Windows fails with "invalid JSON"
surface: sessions
severity: P2
status: open
found: 2026-11-30
lane: op10-register
fix:
origin: customer
report: Customer email in the 2026-11-30 support intake (cross-platform import rejected as invalid JSON); sanitized, no mailbox link kept here
affected: An export made on macOS, imported on Windows; builds not recorded in the intake plan. found is the intake date; the mail's own date is not recorded in the intake plan
family: station-backup
installer: unverified
recovery: unconfirmed
---

# Importing a Mac station export on Windows fails with "invalid JSON"

## Symptom

The customer exports their station on a Mac and imports the file on Windows. The import refuses it as invalid JSON.

## Repro

Not reproduced with the customer's file, which this lane has not seen. The intake plan found that a file that cannot be read was labelled "not valid JSON". The named cases are pinned in test/backup-import-sniff.test.js.

## Evidence

The 0.15.5 intake fix plan (11-30): the Mac export is plain UTF-8, so encoding is not the cause, and a read failure was mislabelled as invalid JSON at both import doors.

## Verdict

Open. Source change a1062bd62 is on local trunk feat/harness-backend only (merge 3cff43039; trunk read at 7c6f9dfb0 on 2026-12-02). It is not pushed and is in no release: the newest public build, v0.15.5, does not contain it. Both import doors now say what the picked file is before parsing it (a zip, a macOS "._" companion file, an empty or cut-off copy, an unreadable pick, a recovery bundle). That makes the message true; it does not import a file that is one of those things, and which of them the customer picked is unknown. No cause is established for this report. Run by the register lane on 2026-12-02 on trunk 7c6f9dfb0: test/backup-import-sniff.test.js exited 0 with no FAIL line. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


