# Pre-cut checklist: the next StarNet update (draft 2026-12-07)

Scope: local trunk `809121356` = frozen scope `75c3f11c8` (local tag `release-scope/2026-12-07`) + release-prep
merge `2e69c7fae` + its digest. Public today: v0.15.5 (`a41235372`). Nothing below runs without Andrew's go
where marked **GO**; every other step is local and reversible.

Legend: [x] done · [ ] owed · **GO** = needs Andrew's explicit yes at that moment.

## 0. Scope and decisions

- [x] Scope frozen (BOARD.md, 12-07); release-prep lane landed on his "Yes, merge it".
- [ ] **Version number** (proposed 0.16.0). **GO**
- [ ] Defaults that change for existing users, each kept or reverted on his word: Codex reasoning low → medium for
      agents that never picked; after-run reflection on the small model.
- [ ] Owed text outside the app: website docs and the published spend-aware-work skill still name things the
      easy panels moved (check every SPENDING LIMITS / USAGE mention).

## 1. Prove no new issues (his 11-27 standing order)

- [ ] Tag-vs-candidate diff: the same input on v0.15.5 and the candidate across every surface the diff touches;
      each user-visible change in plain words with who hits it; old bugs listed apart.
- [ ] One drive per new feature against its line in NOTES_NEXT.md (every **[verify]** there).
- [ ] Rollback data: seed a station on the candidate WITH the new data (packed save, a space room, a measured
      receipt, a learning receipt), open it on 0.15.5, write down what is lost or hidden. This decides the
      "Going back" note. The upgrade gate's rollback leg (35 HELD / 0 BROKE) covers only the old scenarios.
- [ ] The first launch after updating (desktop shell order: the window opens while the engine starts) on a real
      installed 0.15.5 station with sessions, routines and sign-ins. No gate runs src-tauri.

## 2. The cut commit (in this lane, then merged)

- [ ] `npm run release:bump <ver> --no-tag` (5 pins + RELEASE_NOTES.md scaffold). **GO** (the version)
- [ ] Paste the opening and the notes body from NOTES_NEXT.md; re-measure the opening (≤ 520, now 405).
- [ ] Commit, then the claims re-lock as the LAST commit, alone (`relock-surface.mjs`, bare `claims.mjs` = PASS).
- [ ] Merge into trunk through the ritual. From here **commit nothing** until the tag.

## 3. Receipts on the EXACT final head

- [ ] `gate.mjs fast` and `gate.mjs http` green, plus `npm run test:upgrade` (v0.15.5 → head) with its receipt
      in `.dogfood/gate-receipts/<head>.upgrade.json`; also the rollback leg (`--from <head> --to v0.15.5`).
- [ ] `node scripts/qa/receipt-lint.mjs`.
- [ ] Build an installer from a fresh detached tree at that head (`npm ci`, real node.exe, signing key from
      Andrew's machine), install over a real 0.15.5 station, then `qa:smoke:installed` with
      `STARNET_SMOKE_EXPECTED_HEAD` / `STARNET_SMOKE_ARTIFACT`.
- [ ] Guardian on a frozen trunk, `qa:journeys`, `qa:beginner`, then `npm run qa:ready` LAST = READY (paste the
      receipt). Never commit Guardian/Beginner rows.
- [ ] `npm run release:ritual:dry` clean.

## 4. Push, CI, tag (each its own GO)

- [ ] gitleaks over `origin/feat/harness-backend..HEAD`, each hit classified (no values printed). No agent
      trailers in any commit (none found in the release-prep range).
- [ ] Push trunk ALONE: `git push origin <head>:refs/heads/feat/harness-backend`; wait for CI (secret-history,
      Linux fast gate). **GO**
- [ ] Push the single tag: `git push origin refs/tags/v<ver>` (never `--tags`); it fires the release train. **GO**

## 5. Draft, Publish, after

- [ ] Wait for the WHOLE desktop-build run (Mac notarization included), then T0 (`t0-clean-install-proof.yml
      -f tag=v<ver>` with build_run_id) and G1 (`g1-packaged-lifecycle.yml`, explicit `baseline_tag=v0.15.5`).
- [ ] Platform parity: the draft holds `-setup.exe` + both mac DMGs (aarch64 + x64) + updater feed; no Linux,
      no "darwin" in visible names.
- [ ] Pre-Publish report naming EVERY waiver (soak, Mac hardware test not done, any deadline raised). Each lane
      riding the cut gets its section.
- [ ] Publish. **GO** Then UPDATE CENTER on a 0.15.5 install, the public canary, rollback ready (mark the
      release pre-release → v0.15.5 is latest again).
- [ ] Website (stage-website-deploy, `--branch main`) and GitHub replies (#207, #208, #194, #203, #198,
      #185/#189/#197, #211), each after re-checking against what shipped. **GO** each.

## Known open, not blocking unless he says so

- The dashboard and `starnet watch` don't reconnect after a station restart.
- Scheduling audit findings 2–10.
- Never checked live: the real desktop build HUD and title bar, the voice panel with a real mic.
- No physical Mac test (CI Mac legs + notarization only): record it in the cut record.
