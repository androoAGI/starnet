---
fingerprint: c2a6c3c8
slug: once-routine-reported-missing
title: Customer reports an ONCE routine absent from Active Routines
surface: autonomy
severity: P1
status: fixed
found: 2026-09-01
lane: reliability-followup
fix: 2b976f5f3df07473b2df8963690421f83ce0a45f
origin: customer
report: support-2026-09-01-once-routine-reported-missing
affected: Windows 11 v0.10.12; version corrected by reporter in follow-up on 2026-09-01
family: durability-and-visibility
installer: verified
installerVersion: 0.15.5
installerSha256: 833ae627c2b3f016821fa8b19a8071c8ea0103b6b4e475af00a735dc1d568705
installerEvidence: GitHub Actions run https://github.com/androoAGI/starnet/actions/runs/46955440560 (2026-12-02), artifact installed-journey-once-routine-v0.15.5, receipt installed-journey-receipt.json, schema starnet.installed-journey-receipt.v1, verdict PASS, 13 of 13 checks; driver scripts/qa/installed-journey-once-routine.mjs at 2d3a07d74 on branch agent/op10-installed-proof (not on trunk). Artifact: the public release installer StarNet_0.15.5_x64-setup.exe, 462,567,000 bytes, Authenticode Valid, installed silently on a fresh GitHub-hosted Windows Server 2025 x64 VM; the running app reported build a41235372f181bff86aad05246fcbd324ccdc6df. Behavior on it: an ONCE routine was made in the INBOX card of the installed UI; the station saved it and its reply to the save was dropped on the wire; the card said save not confirmed, check AUTOMATION before retrying, and kept the draft; AUTOMATION listed the routine once, so nothing was retried; after the window was closed, the processes were ended and the app cold-started, the AUTOMATION list, GET /api/cron and cron.jobs.json each held exactly one routine with the requested settings. Limits: synthetic two-agent station, no account, no real provider; the routine was never fired; the click on the INBOX prop was replaced by the handler it calls; the reply loss was injected; the save whose reply arrives was not driven; Windows Server 2025, not the reporter's Windows 11; the reporter's disappearance on v0.10.12 was never reproduced. Covers the public v0.15.5 Windows x64 installer only: it does not verify the 1.0 candidate and does not show the reporter recovered.
recovery: unconfirmed
---

## September 11 engineering disposition

Engineering work closed for the reproduced false routine-creation confirmation and lost-acknowledgement paths. INBOX now confirms the persisted job through a fresh list and preserves the draft on ambiguity. Real UI creation/readback and installed update/restart/due-time checks retained exactly one routine and completed it once. The original missing job cannot be reconstructed without its historical data. Customer confirmation is not a prerequisite for this source closure. `recovery: unconfirmed` remains unchanged, and no new installer-specific outcome is inferred. Earlier open/pending statements below are historical and are superseded by this engineering decision. See `docs/releases/0.11.2/PUBLIC_RELEASE.md`.


# Customer reports an ONCE routine absent from Active Routines

## Symptom

INBOX creation appears successful but the routine cannot be found in Active Routines.

## Repro

Customer path: create an ONCE routine from INBOX, open Active Routines, then restart. Current source reproduces related confirmation races but not the historical disappearance.

## Evidence

docs/archive/2026-09/EMAIL_BUG_FOLLOWUP_2026-09-04.md; test/cron.api.test.js

Release verification 2026-09-06 re-read the original support thread and attached Markdown report. The reporter corrected v0.9.0 to v0.10.12 and identified Windows 11. INBOX → FIRES AT RESEARCHER → ONCE returned success twice, while AUTOMATION showed NO ROUTINES YET, including after restart. No job ID, save/list response, or later recovery confirmation was supplied. The exact candidate bd65c7737 passes the full 101-suite HTTP gate; those local fixtures do not establish the historical disappearance's cause.

## Verdict

Current disposition: Engineering work closed for the reproduced false routine-creation confirmation and lost-acknowledgement paths. INBOX now confirms the persisted job through a fresh list and preserves the draft on ambiguity. Real UI creation/readback and installed update/restart/due-time checks retained exactly one routine and completed it once. The original missing job cannot be reconstructed without its historical data.

Historical investigation notes (superseded for engineering closure):

Keep historical disappearance open. 2b976f5f3 repairs false confirmation and preserves drafts after ambiguous saves; docs/archive/2026-09/EMAIL_BUG_FOLLOWUP_2026-09-04.md explicitly says historical loss did not reproduce. Need affected job id and sanitized save/list diagnostics.

## Regression

Exact before/after customer reproduction is pending; see Repro and Verdict.

2026-09-05 local recheck on source `94bff3a5f`: the real INBOX UI passed create/readback,
stale-arm, lost acknowledgement, missing-row and duplicate cases. Restarting the seeded
sidecar with `--keep` preserved exactly one named ONCE routine visible in Active Routines.
See `qa/digests/2026-09-05-release-blockers.md`. Historical disappearance and installer/customer
recovery remain unverified; no closure inferred from this passing local path.

## Sibling coverage

{
  "adapters": [
    {
      "target": "routine creation",
      "state": "not-applicable",
      "reason": "The repaired persistence/readback contract does not depend on an inference adapter."
    }
  ],
  "entrypoints": [
    {
      "target": "INBOX routine save",
      "state": "covered",
      "test": "test/frontend-fetch-truth-ratchet.test.js",
      "scenario": "creation preserves response status and confirms saved job through a fresh list",
      "gate": "fast"
    },
    {
      "target": "routine API",
      "state": "covered",
      "test": "test/cron.api.test.js",
      "scenario": "persisted routine creation and list contract",
      "gate": "http"
    }
  ],
  "displays": [
    {
      "target": "original customer missing routine view",
      "state": "blocked",
      "reason": "Affected-customer retest remains unconfirmed; this does not prevent closing the independently reproduced and verified source repair under the owner decision of September 11."
    }
  ],
  "lifecycle": [
    {
      "target": "one-shot completion",
      "state": "covered",
      "test": "test/cron.oneshot.test.js",
      "scenario": "one-shot jobs complete and disable after execution",
      "gate": "fast"
    },
    {
      "target": "routine durability",
      "state": "covered",
      "test": "test/cron.durability.test.js",
      "scenario": "persisted scheduling state survives storage transitions",
      "gate": "fast"
    }
  ]
}

## September 10 release follow-through

A Just once routine created through the installed UI survived a canary update, remained visible, fired once and showed completed in Automation. Job 1037758e-f7f3-4a77-9287-2add0002b2fb completed run 9a03ff10-6d92-4cb9-be86-ca44b58d6e5f, delivered ONCE_0112_OK, repeat.completed=1, enabled=false, nextRunAt=null. It remained completed after the next install. This proves the current path on the test station; the affected customer's missing job ID/save and recovery remain required.

Current receipts and remaining acceptance: [0.11.2 follow-through](../../docs/releases/0.11.2/FOLLOWTHROUGH.md). Status remains open pending the affected configuration.

## Installer header review, 2026-12-02

Reviewed for Operation 1.0 by the register lane. The September receipts named here do not advance the header. It was advanced later the same day on a new receipt: see the next section.

The installed run described above is on the reported platform and the reported path: a Just once routine made through the installed Windows UI, kept across a canary update, fired once. Its receipts are tracked: `qa/evidence/0.11.2-merge-audit/closeout/installed-before-history.json` (canary fbaab109f), `qa/evidence/0.11.2-merge-audit/closeout/installed-after-history.json` (canary afd1da77f) and `qa/evidence/0.11.2-merge-audit/closeout/once-completed-ui.json`.

Those receipts record the SHA-256 of the installed executable (f48a7bb2c69a61cd9bbc6a8b94aa7a2b1a1e4d2de991c41acbff1f76a3765fb5 before the update, e95cee9e45b0e5e474c505ac9d74dcdd85c1b864a39244956c5fdbe87163ffcc after), not of the installer. `docs/releases/0.11.2/FOLLOWTHROUGH.md` says the installers stayed in an untracked folder of the audit worktree; that worktree is no longer on this machine. `installer: verified` needs the installer's exact SHA-256, and no tracked receipt gives one for either canary, so the header cannot be advanced without inferring it.

What was missing: a receipt that names the installer hash of a build that ran this path. The Operation 1.0 installed journey for this record (lane op10-installed-proof) wrote one on 2026-12-02, on the public v0.15.5 installer.

This review covers the 0.11.2 canaries of September 2026 only. It does not verify the 1.0 candidate.

## Installed receipt on public v0.15.5, 2026-12-02

Header changed to `installer: verified` on one receipt, downloaded and read by the register lane itself. `recovery: unconfirmed` is unchanged.

Receipt: GitHub Actions run https://github.com/androoAGI/starnet/actions/runs/46955440560 (workflow t0-clean-install-proof, job installed-journey, concluded success on 2026-12-02), artifact `installed-journey-once-routine-v0.15.5` (GitHub digest sha256:097f2be21822dae55aeec5f1da76f09f9194410562018bd89f925211f74fe85d), file `installed-journey-receipt.json` (SHA-256 a71f58dfc4579937d7819336ce32a526ac5f28e422f2c8cad55638505ff76c52 as downloaded), schema starnet.installed-journey-receipt.v1, verdict PASS, 13 of 13 checks. The driver is `scripts/qa/installed-journey-once-routine.mjs` at 2d3a07d74f72666457122786b612a5e68004452b on branch agent/op10-installed-proof, which is built on the v0.15.5 tag and is not on trunk. The receipt is an Actions artifact that GitHub lists as expiring on 2027-03-02; it is not tracked in this repository.

What ties the run to the artifact:

- Installer StarNet_0.15.5_x64-setup.exe, 462,567,000 bytes, SHA-256 833ae627c2b3f016821fa8b19a8071c8ea0103b6b4e475af00a735dc1d568705, Authenticode status Valid. GitHub reports the same digest and size for that asset of release v0.15.5 on androoAGI/starnet-releases (read on 2026-12-02).
- The running installed app reported source a41235372f181bff86aad05246fcbd324ccdc6df, version 0.15.5, not dirty: the commit the v0.15.5 tag points at. Installed executable SHA-256 b611e9b0c6061305edf366a73673931a501a1ac0a493c1b23c263916b49fe4ff.
- This record's fix commit 2b976f5f3 is an ancestor of v0.15.5 (first tag containing it: v0.11.0). Ancestry alone does not advance the header; the run does.

What was observed on it, on a fresh GitHub-hosted Windows Server 2025 Datacenter 10.0.26100 x64 VM with no earlier StarNet and a new user profile:

1. In the INBOX card of the installed UI: ADD A SCHEDULE, ONCE, a task typed, tomorrow 9:00 AM picked, SAVE SCHEDULE pressed.
2. The station answered 200 and saved the job. That reply was dropped on the wire, so the page saw a failed request. The card said "save not confirmed — check AUTOMATION before retrying", kept the draft and left the form open. Screenshot 03-after-lost-acknowledgement.png in the artifact shows the sentence.
3. AUTOMATION, opened from the card, listed the routine once. Nothing was retried.
4. The window was closed. The app stayed resident because scheduling was armed, so its processes were ended by pid and the installed executable was started again (shell pid 6516 to 5744, station pid 8524 to 9676).
5. After that cold start: one row in the AUTOMATION list, one job in GET /api/cron and one job in cron.jobs.json (file SHA-256 6b2d53ff59508796596228df205a2e9d96b501bb3fcc9be5a53e00690ab31ff1), each with the requested task, ONCE at 2026-12-03T09:00:00Z, the picked agent, its line, enabled.

Limits, from the receipt and from reading it:

- The station was synthetic (a two-agent fixture save posted from inside the page), no account was signed in and the provider key was an invalid placeholder. No model call was made and the routine was never fired.
- The click on the INBOX prop was replaced by the handler that click calls. After the reopen, AUTOMATION was opened by the call its dock key makes.
- The lost reply was injected with the debugger. The save whose reply arrives normally was not driven in this run.
- The machine ran Windows Server 2025, not the reporter's Windows 11.
- The reporter's disappearance on v0.10.12 was never reproduced and its cause is still not known. The pass shows the current path holds on this build.

This covers the public v0.15.5 Windows x64 installer only. It does not verify the 1.0 candidate, any Mac build or the reporter's recovery.
