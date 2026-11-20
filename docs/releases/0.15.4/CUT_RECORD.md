# StarNet v0.15.4: cut record

The record of how v0.15.4 was cut, gated and published. Written on 2026-11-20 between about 00:20Z and 00:26Z, after Publish.

- **TIP is the tagged commit.** This file lands on `agent/release-0154` after the tag. It is not part of what shipped.
- **Sources.** The release session's cut log (`gen-trees/_logs/release-0154/PLAN.md`), the committed waiver `docs/releases/0.15.4/SOAK_WAIVER.md`, the local gate logs and receipts in `gen-trees/_logs/release-0154/` (written `<logs>/` below; not in this repo), the release session's transcript for Andrew's words, and the CI runs. Run IDs, commits, counts, times and digests were read from `gh`, `git` or an evidence file while this was written.
- **This is a mini update.** It follows the 0.15.3 recipe (`docs/releases/0.15.3/CUT_RECORD.md`) and records only what differs or was re-proven.

## 1. Identity

| Item | Value |
|---|---|
| Version | 0.15.4, all five version pins (preflight row PASS) |
| TIP | **124b20a6b714ee312e9fd755591d9a8f610c25b9**, "test(release): the file-upload boundary pin follows Full Power never asks; the context self-lock test joins the fast list" |
| Tag | `v0.15.4`, lightweight, made on TIP with `<logs>/tag-push.sh`, pushed 2026-11-19T22:09:13Z (only that tag). Origin `refs/tags/v0.15.4` = TIP |
| Branch | `agent/release-0154`, forked from the 0.15.3 cut record 94290b2e7. A branch-based cut (waiver §5). Origin `agent/release-0154` = TIP at Publish |
| Published | `androoAGI/starnet-releases` v0.15.4, publishedAt 2026-11-20T00:17:31Z, marked latest. Source mirror `androoAGI/starnet` v0.15.4, 00:19:36Z |
| Draft assets | 9: the Windows installer, two DMGs, two Mac update archives, three `.sig` files, `latest.json` |
| Windows installer | `StarNet_0.15.4_x64-setup.exe`, 462487160 bytes, sha256 538ad8579babaf1aef294150281ec39f004b3d725262b4be842380e7d5e32add |
| Authors | andro only on every commit; no agent trailers |

## 2. What it contains

On top of 94290b2e7 (the v0.15.3 tag plus its record):

| Commit | Change |
|---|---|
| bd4e4b3fc | Full Access never asks before a command after outside content (`sidecar/taint.js`) |
| f44a3f692 | Full Access stays on through a model, prompt or skills change (`sidecar/index.js`) |
| 39bfb2418 | The one-time permission-seal upgrade keeps Full Access and FULL BYPASS (`sidecar/authority-seal.js`) |
| 7bba29248 | Full Power writes host files unasked, `.env`/`.git` included (`sidecar/index.js`, `permissions.js`, `pathtrust.js`) |
| 935d1a6eb | Context meter self-lock fix, a pick of d2ed92a71 from `agent/ctx-selflock-1119`; one `harness.js` conflict, resolved by keeping this line's `stepDelta` term inside the new guard |
| 4ae1990e2, 60a5e2e21, 26885aad6, 5827a243f | Version bump, notes, waiver, claims re-lock |
| 124b20a6b | Tests only: `test/api-continuation-boundary.test.js` followed the new rule; `test/ctx-overhead-selflock.test.js` joined `test/fast.list` |

The four Full Power changes reverse parts of the 0.15.3 security hardening (GHSA-2hpj-9wm7-rvg5 items #2 and #6 and the reviews named in waiver §1). That is the owner's decision of 2026-11-19, recorded in `docs/DECISIONS.md`. Not included: the local-trunk commits 0.15.3 left out, and anything the local trunk gained since, except the context fix.

## 3. CI, train, draft and public runs

All on TIP 124b20a6b unless stated.

| Run | ID | Result |
|---|---|---|
| secret-history (first, alone) | 44611801313 | success |
| fast-gate | 44612121060 | success on attempt 2 (§3.1) |
| soak | 44612131596 | success |
| desktop-build, `require_signed_mac=true` | 44612137586 | success: four builds, both notarize jobs, Intel installed acceptance |
| floor-canaries (pre-tag) | 44612126092 | red only on `web-search` and `update-host`, by design before the release exists |
| Pre-tag T0 (build 44612137586, installer f02ec248…7c16, baseline v0.15.0) | 44620599133 | success: clean install, lifecycle PASS, v0.15.0 → candidate continuity PASS |
| release-train (the tag push) | 44625839727 | success on attempt 2 (§3.1), finished 2026-11-20T00:10:31Z |
| T0 on the draft | 44643922514 | success: clean install and first launch of the draft's own installer (sha 538ad857…) |
| G1 on the draft | 44643926352 | success: Windows lifecycle PASS, macOS lifecycle PASS |
| G1 public canary, `baseline_tag=v0.15.0` (after Publish) | 44644741892 | success: `public-updater-canary`, `lifecycle`, `lifecycle-macos` |
| floor-canaries (after Publish) | 44644746390 | `update-host` green; red only on `web-search` (red from hosted runners since 0.15.0, code unchanged) |
| sync-source-release | 44644751302 | success |

Draft review (`<logs>/draft-review.cjs`, output `<logs>/draft-review.txt`): 20 checks PASS. The release was a draft, 9 assets, `latest.json` version 0.15.4 for exactly `windows-x86_64`, `darwin-aarch64` and `darwin-x86_64`, each URL pinned to the tag, each signature equal to its `.sig` asset, draft body and manifest notes equal to the tagged `RELEASE_NOTES.md`.

`npm run release:verify-host -- --expect-version 0.15.4` after Publish: ALL CHECKS PASSED (`<logs>/verify-host-0154.txt`). starnetos.com, read in a browser at about 00:19Z: v0.15.4 and three v0.15.4 download links. No website deploy was made.

### 3.1 Reruns

- **fast-gate, http shard 2/4:** `unattended-hold.e2e.test` failed with "routine store is busy" (a 500 on a routine save). Green locally. `gh run rerun --failed` → green on attempt 2.
- **release-train, Intel Mac build:** the step "Submit macOS DMG for asynchronous notarization" failed with `HTTPClientError.connectTimeout` during the upload to Apple's notary service. Not a signing or product result. `gh run rerun --failed` → green on attempt 2; notarization, the Intel installed acceptance, assemble and stage-draft ran in that attempt.
- **An early pre-tag T0 (44616181208)** was refused with "Not a completed desktop-build run". It was dispatched too early; it is not a product result.

## 4. Local gates on TIP

Run in `gen-trees/fullpower-never-asks` at 124b20a6b, one at a time, receipts in `<logs>/final-*.receipt`.

| Gate | Result | When |
|---|---|---|
| claims | 64 OK | 2026-11-19 21:19Z |
| `test:fast` | 1884 of 1884 | 21:21Z to 22:03Z |
| `qa:beginner` | PASS | 22:03Z to 22:04Z |
| `qa:journeys` | 139 of 139 | 22:04Z |
| `test:http`, whole list, deadline raised to 2 h | 401 of 401 | 22:48Z to 2026-11-20 00:06Z, **after the tag** |

Receipt lint on the fast log and the tagged-tip HTTP log (`<logs>/receipt-lint-tagged-124b20a6b.txt`): OK, 0 false greens, 3 allow-listed steps.

**The first local fast gate was red.** On the earlier tip 5827a243f, 2 of 1883 steps failed, both from this cut: `api-continuation-boundary` still pinned the old rule, and the picked context test was in no list (`test-list-completeness`). 124b20a6b fixed both and became TIP. Receipts for that tip are kept in `<logs>/oldtip-5827a243f/`.

## 5. Readiness, waiver and Andrew's words

- **qa:ready on TIP:** NOT READY on exactly the two waived rows, Green Guardian and installed-exe smoke (`<logs>/ready-124b20a6b.txt`).
- **Ritual and preflight before the tag:** PASS 11, FAIL 1 (qa:ready), WARN 5, SKIP 1. **After the tag** (`<logs>/preflight-tagged-124b20a6b.txt`): PASS 10, FAIL 1, WARN 6, SKIP 1; the one moved row is "tag v0.15.4 not yet local", a WARN once the tag sits on HEAD.
- **The waiver** is `docs/releases/0.15.4/SOAK_WAIVER.md`: the 12-hour source soak and the 48-hour installed soak were not run.

Andrew's words, in order:

| When | Asked | His words |
|---|---|---|
| 2026-11-19 | Whether to put out a mini update at once; told the cut stops before any push, tag or publish | "YES then go for it immediately and include the context bar not resettting session included as well" |
| 2026-11-19, before 20:44Z | Whether to push the branch for CI | "Yes, push for CI" |
| 2026-11-19, about 21:35Z | "Tag v0.15.4 once CI, install proof and the short local gates are green, skipping the repeat HTTP pass?" with Publish named as a separate yes | "yes please go FULL BLAST we need this fix and update out as quickly as possible" |
| 2026-11-20, between 00:12Z and 00:17Z | Told the draft was staged, the review passed, T0 and G1 on the draft were running, and Publish waited for his yes | "perfect publish asap please and let me know when its out" |

### 5.1 Deviations from the written process

- **The Publish go came before the waiver report.** The process is a pre-Publish report naming every waiver item, then his yes. He gave the go on the "draft staged" status message. The release session published as soon as T0 and G1 on the draft were green, and named every item to him in the message that reported the release was out, with the rollback. There is no separate sentence from him accepting the soak waiver; his go for Publish is the only signature.
- **The tag went out before the local HTTP pass on TIP finished.** At tag time the local HTTP proof was the 401 of 401 pass on the previous tip 5827a243f plus the four CI HTTP shards on TIP. TIP differs from that tip by two test files, neither an HTTP-list step. The ritual's "test:http green at HEAD" row read that earlier log. The whole list then passed on TIP at 00:06Z, before Publish.
- **Waiver §2 says every local gate runs whole on TIP before the tag.** The HTTP item above is the one departure.

## 6. Known issues and not verified

- **Not driven in the live window.** None of the five changes was clicked through in the desktop app. They rest on tests against booted hermetic stations, module tests, and the install and lifecycle proofs.
- **Full Access kept from 0.15.0 is proven by tests only.** T0's v0.15.0 continuity fixture uses ask-first agents. The kept case rests on the authority-seal tests (module and booted).
- **The 0.15.3 → 0.15.4 UPDATE CENTER path was not run.** The public canary proves the updater from v0.15.0.
- **Stations already on 0.15.3 do not get Full Access or FULL BYPASS back from this update.** The user turns it on once more. The release notes say so first.
- **The context fix's live proof** was run by the lane that built it and was not re-run in this cut. Its poison source is unconfirmed; the fix covers any source.
- **`web-search` floor** is red from hosted runners, as in 0.15.0 and 0.15.3.
- **Rollback:** mark v0.15.4 pre-release on `androoAGI/starnet-releases`, so `releases/latest` falls back to v0.15.3.

## 7. Follow-ups

- Merge `agent/release-0154` back into local `feat/harness-backend`. It is a real merge and owes its own gate. Andrew's go.
- Retire `agent/ctx-selflock-1119` once the merge-back lands.
- Updater key: the second offline copy is not attested, and CI signs with an empty key password (runbook §4.4). Andrew's items, open since 0.15.3.
- Remove the side worktree `gen-trees/release-0154-fix`.
- This file is committed on `agent/release-0154` locally and is not pushed.
