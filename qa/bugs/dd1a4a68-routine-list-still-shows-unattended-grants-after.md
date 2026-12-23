---
fingerprint: dd1a4a68
slug: routine-list-still-shows-unattended-grants-after
title: Routine list still shows unattended grants after an agent model change withholds them
surface: autonomy
severity: P2
status: fixed
found: 2026-12-06
lane: op10-decisions-b1-b3
fix: 30c0a8ea4 0643f3294
origin: audit
---

# Routine list still shows unattended grants after an agent model change withholds them

## Symptom

When the Commander changes an agent's model, the station intentionally withholds that agent's previously granted unattended routine permissions on the next fire (emitting a runtime notice explaining the routine ran without its unattended grants because it would run on the new model instead of the model its grants were given for), yet the routine list in SCHEDULING continues to display those grants without marking them paused or stale until re-granted.

## Repro

1. Create an ask-first agent routine or a Full Access script routine with an unattended terminal grant on a station running on model A.
2. Change that agent's model to model B via the roster / agent config.
3. Inspect the routine list in SCHEDULING (and `GET /api/cron`): the routine still shows its original unattended grant as active rather than paused/stale for model B.
4. Trigger the routine unattended: the fire withholds the unattended grant with `"this routine ran without its unattended grants: it would run on <model>, not the model its grants were given for. Grant them again in SCHEDULING"`.

## Evidence

- Upgrade gate scenario `test/upgrade/scenarios/routine-grants.js` (`granted-routine-runs-after-model-change` and `script-routine-runs-after-model-change`), carried across `v0.15.5 -> e2e076228` in `.dogfood/gate-receipts/e2e0762282f251ef6d6be16a0bf2f12341e45a97.upgrade.json`.
- Model-pin withholding check in `sidecar/index.js:7471`.
- Product decision locked by Andrew on 2026-12-05 in `docs/DECISIONS.md` (audit B3): keep unattended grants withheld on agent model change; fix the routine list / UI so withheld grants clearly display as paused/stale and prompt re-grant instead of reading active.

## Verdict

Fixed in 0.17.0. The schedule's row says its extra access is paused after a model change, and REVIEW ACCESS gives it back (upgrade scenarios model-change-is-shown and one-yes-gives-it-back in test/upgrade/scenarios/routine-grants.js). A Full Access agent's script schedule keeps running (script-routine-runs-after-model-change). Withholding an ask-first agent's grant stays intentional (docs/DECISIONS.md, 2026-12-05).
