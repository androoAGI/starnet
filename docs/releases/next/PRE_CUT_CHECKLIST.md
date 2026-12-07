# Pre-cut checklist: the next StarNet update (draft 2026-12-07)

Scope: local trunk `809121356` = frozen scope `75c3f11c8` (local tag `release-scope/2026-12-07`) + release-prep
merge `2e69c7fae` + its digest. Public today: v0.15.5 (`a41235372`). Nothing below runs without Andrew's go
where marked **GO**; every other step is local and reversible.

Legend: [x] done · [ ] owed · **GO** = needs Andrew's explicit yes at that moment.

## 0. Scope and decisions

- [x] Scope frozen (BOARD.md, 12-07); release-prep lane landed on his "Yes, merge it".
- [x] **Version number: 0.16.0** (Andrew, 12-07).
- [x] Both default changes KEPT (Andrew, 12-07): Codex reasoning low → medium for agents that never picked (a saved
      level is kept); after-run reflection on the small model (`STARNET_AUX_SMALL_REFLECTION=0` reverts it).
- [ ] Owed text outside the app: website docs and the published spend-aware-work skill still name things the
      easy panels moved (check every SPENDING LIMITS / USAGE mention).

## 1. Prove no new issues (his 11-27 standing order)

- [ ] Tag-vs-candidate diff: the same input on v0.15.5 and the candidate across every surface the diff touches;
      each user-visible change in plain words with who hits it; old bugs listed apart.
- [ ] One drive per new feature against its line in NOTES_NEXT.md (every **[verify]** there).
- [x] Rollback data (12-07 probe, real page each step): 0.15.5 deletes every prop type new in 0.16.0 on its first
      save, for good (painted desks, space consoles; the seated agent moves to a known desk). Sessions, routines,
      sign-ins, receipts and packed saves go back cleanly. The notes say so; no scope reopened (Andrew 12-07).
- [ ] The first launch after updating (desktop shell order: the window opens while the engine starts) on a real
      installed 0.15.5 station with sessions, routines and sign-ins. No gate runs src-tauri.

## 2. The cut commit (in this lane, then merged)

- [ ] Clear the trunk checkout's untracked items before the final re-lock and `release:preflight` (preflight WARNs
      on them; `relock-surface.mjs` refuses an unclean tree). 12-07: `Microsoft/`, `gate-http3.out`, `docs/research/`,
      and seven `docs/*.md` plans (FIX_PLAN_0155_COMBINED, FIX_PLAN_0155_INTAKE, GOOGLE_VERIFICATION_SUBMISSION_2026-11-30,
      HANDOFF_SESSION_2026-12-03, MARKETPLACE_HANDOFF_2026-12-02, MASTER_PLAN_EASY_STARNET_2026-12-06, WAVE_1_2_DIFFERENCES).
      MOVE them (never delete) to `C:/Users/andro/starnet-ops/archive/trunk-untracked-<date>/`; memory points at docs/research, so
      update that pointer. Re-list right before the move: other sessions may add files.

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
- [ ] **Phone app (`starnet-relay` on Fly) deploy, with Publish.** The live phone app is the 10-02 build
      (ac17da7ce); trunk carries 14 phone-app commits since (pictures included), server.js unchanged. It serves EVERY
      station, old ones too: before deploying, drive trunk's phone app against a 0.15.5 station and a 0.16.0
      station (threads, a picture-only turn, sending a picture to an old station). Hand Andrew the exact
      `flyctl deploy` command. **GO**. Not deployed = cut the phone clause from the notes before Publish.
- [ ] Separate from the app, owed since 11-22: cloud billing fix d93427d (agent/credits-truth-1122, a call that sent
      no output costs nothing) is NOT on `live` 75f8128. ff `live` → d93427d and deploy from `live`, then
      `fly machine start` + `/healthz`. **GO**. Cloud deploys go before the website.
- [ ] Website (stage-website-deploy, `--branch main`) and GitHub replies (#207, #208, #194, #203, #198,
      #185/#189/#197, #211), each after re-checking against what shipped. **GO** each.

## Known open, not blocking unless he says so

- **For 0.16.1+ (Andrew 12-07, not this cut):** the world loader drops every prop type it does not know on load, so
  any older build deletes newer art on its first save (proven 0.16.0 -> 0.15.5, 359 types). Keep unknown types in the
  doc (unpainted, non-blocking) instead of stripping them, so later art drops survive a trip back to 0.16.1+.

- The dashboard and `starnet watch` don't reconnect after a station restart.
- Scheduling audit findings 2–10.
- Never checked live: the real desktop build HUD and title bar, the voice panel with a real mic.
- No physical Mac test (CI Mac legs + notarization only): record it in the cut record.
