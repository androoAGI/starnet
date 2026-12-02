# 0.15.5 owner soak waiver

> **Signature status is in §5: Andrew's words waiving the 48-hour soak are recorded there. His explicit yes to this waiver as written is asked for in the pre-Publish report, and Publish does not happen without it.**
> Committed as `docs/releases/0.15.5/SOAK_WAIVER.md` on `agent/cut-0155-1125` **before the tag**.
> Precedents: [0.15.4](../0.15.4/SOAK_WAIVER.md), [0.15.3](../0.15.3/SOAK_WAIVER.md).

## 1. Decision

**The 48-hour installed soak and the 12-hour source soak (`npm run qa:soak:release`) are WAIVED for 0.15.5**, subject to §5. No elapsed-time wait is required for this release.

This is a release-specific owner decision. No later version inherits it, and it does not change the default procedure (`docs/RELEASE_READINESS.md`, `docs/RELEASE_RUNBOOK.md`).

His words name the 48-hour soak. The 12-hour source soak was not run either, and "as quickly as we can" is read as covering it; the pre-Publish report asks his yes to both by name.

## 2. What stands in place of elapsed time

None of these is a soak. They are the proofs this release has instead, and each must hold on the tagged commit:

- **The regression hunt** (11-27 to 11-28): the same input on public v0.15.4 and on the candidate across six areas. Twelve issues the update created were found and fixed.
- **The second audit** (11-28): two P1 and twelve P2 findings, verified, fixed and re-run by the release session.
- **Two waiver walks** (11-25 and 11-29): every known limit put to him one by one; his answers are recorded in the pre-publish report.
- **The readiness verdict** (`npm run qa:ready`) on the exact commit: a Guardian cycle (fast tests, HTTP tests, hostile-input sweep, screenshots, golden frames, audit, journeys), the journey and first-time-user runs, and a smoke of an installed build made from that commit.
- **The upgrade gate** from v0.15.4: an existing station survives the update.
- **A cost comparison** (11-29): scripted runs on v0.15.4 and on the candidate make the same number of model calls; request bodies differ by 15 bytes.
- **After the tag, before Publish:** the clean-install proof and the packaged-lifecycle proof on a hosted Windows machine against the staged draft, and the signed Mac builds. Each blocks Publish.

The results for the tagged commit are recorded in the cut record, not here: this file is written before those gates run on it.

## 3. What this waiver does NOT remove

- Every gate in §2, on the tagged commit.
- The pre-Publish report naming every waiver, and his yes to Publish.
- Windows and Mac published together.

## 4. What is accepted by waiving

- **No elapsed-time evidence.** Nothing here shows how 0.15.5 behaves over days: slow memory growth, long sessions, schedules and routines firing over many hours, a real provider's rate limits across a working day.
- **No real-provider workload on the installed build.** The installed smoke checks startup and interaction. The release session typed nothing and started no run on his station.
- **Not proven on real hardware:** a Mac or Linux desktop in use, a real phone, real keystrokes into another app, the in-app updater from public v0.15.4 on a user's machine. The hosted proofs of §2 cover the installer, the lifecycle and the updater on clean machines only.

## 5. Signature

- **Andrew Sims, 2026-11-29**, to the release session, after the preflight passed on the earlier candidate: "we are skipping the 48hr soak and we are just releasing if EVERYTHING is ready and in good standing and we are confident no new user issues will occur, and that we did not create any new issues in the update, then I want to release as quickly as we can".
- **The same day**, asked what 0.15.5 should do about the GEMINI (GOOGLE) sign-in: "Pull it first". The tagged commit is the candidate with that sign-in removed (`docs/DECISIONS.md`, 2026-11-29).
- **Offline updater-key backup**, asked "do at least two offline copies of the updater signing key exist?": "Yes, two copies exist".
- His words waive the soak and order the release once the conditions he names hold. They are not a yes to Publish: that is asked in the pre-Publish report.
- TIP: recorded in the cut record.
- Spend: none. No paid probe runs.

Carry this waiver into the cut record. The public notes cite no soak duration for 0.15.5.
