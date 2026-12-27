# BRAIN.md — start here

**The 5-minute orientation for any agent session (Claude, Codex, or human) opening this repo.**
Last full reconciliation: **2026-08-03** (grounded against the Phase 0–8 cleanup candidate, not doc claims).
Re-measured 2026-11-30 at v0.15.5: the line and file counts below, the shared-contract rule and the doc map.

## What this is

**StarNet** — a real, local-first AI-agent harness wrapped in a living pixel-art space
station, shipped as a downloadable desktop app. You create agents, build the station, and
the layout IS the org: rooms = capability scopes, placed props = real tool grants
(**object = capability**), conveyor items = real work. The core product law is **truthful
telemetry**: the UI never asserts anything the harness can't prove.

- Thesis: beginner-friendly and power-user-complete — sandbox freedom, real work, Factorio-style pride loop. User-work quotas are off by default; limits are opt-in — with ONE shipped exception: a $25/day SOFT spend rail on metered runs (one-click RESUME, editable, 0 = off; `sidecar/budgetcaps.js`, DECISIONS 2026-09-17).
- Lineage: UltronOS (banned from Claude API 2026-04-04) → "v7" fake sim → this real harness
  (reuses v7's canvas + U.bus). Rebranded Skynet→StarNet 2026-06-22; internal `skynet.*`
  keys are intentionally kept.
- The repository desktop version is read from the release pins, never copied into this document. **Five
  locations must agree**: `package.json`, the root entries in `package-lock.json`,
  `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml`, and the `skynet-desktop` entry in
  `src-tauri/Cargo.lock`. `release:bump` moves all five together; release preflight and CI must prove
  their agreement before an artifact is named or tagged.

## Living station direction · from a result to a workflow

Keep CREW and COMMS in reach. A room narrows the view. Each specialist has one personal workstation.
Ask LUNA a question and she walks to that desk. Her answer stays in COMMS, even while a conveyor is
connected. A job from an inbox uses the same seat and sends its result to the outbox. A personal
conversation must never take a queued job, light a production lamp or put a crate on a belt.

For example, after LUNA designs a waitlist page, the Commander can turn that result into a workflow.
Preview highlights her desk, the proposed inbox, both belts and the outbox. Review the instructions
and example before placement. Keep the original conversation intact. Placing a line, sending its first
job and enabling a schedule are separate choices.

The first version connects an unlinked, forward-facing desk or desk2 in its own room. The saved
computer still owns the chair and tools. A half-depth port behind it owns the route and instructions.
Move them together and reconnect both belts. Removing the line leaves the desk. Existing independent
bays keep their jobs. A delivered text packet needs an exact terminal receipt. File and tool shipments
retain their own counting rules. Only observed pending jobs count toward the queue.

Keep the room easy to read as it grows. Prefer a clear row through the existing desk. If it has to
move, preview the original and proposed positions. Protect walkways and doors. If more floor is
needed, show the exact extension or a separate room in Preview. Only Place changes the station. One Undo restores the previous floor. In room view, label each named
workflow at its inbox. Click the inbox to send a new brief and the outbox to read the result.

Next, let several named tasks share one set of ports. A job should keep its chosen instructions,
destination and project through retries. Preserve the default for automated work. Shared room dispatch
comes after named workstations and must show the actual specialist who accepted each job.

Start with a named specialist. Typing “do this for every new client” in COMMS offers a review of the last
finished reply in that chat. Enter still sends a normal message. Review leaves the message in place and
checks the source run before opening the preview. A new client is a brief you send to the inbox.
The station can only start automatically when a real trigger has been configured.

Use the original task and its output to suggest editable defaults. A renamed chat must not change the task.
If exactly one ready line in the room already uses the same specialist, instructions and example, offer to
open it or make a copy. Recheck the floor on click. After a successful delivery, New Job starts with an
empty brief unless the Commander has written a new draft. Send It Again uses the recorded job.
Only offer room-wide assignment when dispatch, motion, cost and the delivered result agree on the worker.
A completed job must reopen by its own identity, even when two jobs share a channel.

## Customer and owner bug fixes

Check [qa/BUGS.md](../qa/BUGS.md) before fixing a reported bug. Create or update its durable
record using [qa/bugs/README.md](../qa/bugs/README.md): origin, affected build, report,
before/after regression, and sibling **adapters, entry points, displays, lifecycle paths**.
Every relevant sibling needs a registered fast/http scenario or an explicit coverage gap.
Run the affected [customer journeys](../qa/CUSTOMER_JOURNEYS.md) plus the normal change gates.
Keep source-fixed, installer-verified and customer-recovered separate; tag ancestry, a closed
issue or a silent reporter cannot establish recovery. Rebuild the index after updates.
These rules apply to internal agent merges as well as pull requests.

## Architecture in one screen

```
npm start  →  node sidecar/index.js  (ONE process, port 8787)
              ├─ sidecar/loop.js      runAgentLoop() — THE agentic loop (messages array,
              │                       tool accumulation/repair; stateless between runs)
              ├─ sidecar/index.js     composition root (~35.3k lines) — routes + subsystem wiring
              ├─ http-body.js / file-response.js / media-service.js
              │                       bounded request/file/media policy extracted from the root
              ├─ run-execution-state.js / domain-store.js
              │                       explicit per-run bookkeeping + normalized singleton persistence
              ├─ providers/           anthropic, openrouter, openai-compat, codex(OAuth), gemini
              ├─ capability/          station layout → tool allowlist (object=capability)
              ├─ tools/builtin/ (53 files) web/browser/computer/fs/shell/notebook/recall/skills/…
              ├─ channels/            telegram, discord, SSE hub, keychain-split secrets
              ├─ mcp/                 MCP connector manager + curated catalog + OAuth 2.1
              ├─ cron*.js             schedules → scripts/real runs → bounded outputs/delivery/pipelines
              └─ *-store.js (10+)     atomic fsync-rename persistence per subsystem

frontend/  (no build step; index.html loads ~280 scripts in order, ~274 of them app/*.js)
              ├─ app/world.js (~13.2k) canvas station renderer — hero agent + crew[] bodies
              ├─ app/app.js           U.bus wiring, roster, run state (frontend OWNS roster)
              ├─ app/chat.js          COMMS window + streaming; recommendPass() = the ONE post-run beat
              ├─ app/recommend.js     THE RECOMMENDATION SPINE — pure one-voice arbiter over every
              │                       proactive channel; drops any offer that can't cite its evidence
              ├─ app/recquality.js    THE QUALITY LOOP (pure) — evidence STRENGTH, belief STALENESS, the
              │  + recqualitystore.js  per-channel outcome EWMA. Strength/quality are bounded WITHIN-tier
              │                       damping (priority order stays the spine's law) and are NEUTRAL when
              │                       state is absent. Weights move only on attributed outcomes: an accepted
              │                       offer stamps the run it spawns (RUN_META.rec) and that run's finish +
              │                       the Commander's 👍/👎 fold back. Floored ≥0.5 — a dud channel gets
              │                       quieter, never silent. A STALE belief may be ASKED about ("still
              │                       true?", same slot + card grammar), never asserted.
              ├─ app/beatcard.js      beat-slot machinery (one visible beat, reserve, FIFO, expiry)
              ├─ app/queryspine.js    keyed GET dedupe, TTL, last-good state, subscriber polling
              └─ app/*                dossier, quests, recruiter, build mode, stores, voice…

shared/    FROZEN contract — events.js (68 event types) + schema.js validator.
           No owner lane: the merge ritual holds them additive-only (add events/fields, never
           rename or remove), checked at merge time.

src-tauri/ desktop shell (Tauri 2, NSIS/dmg, embedded node; credentials.rs owns keychain and
           legacy secret migration; updater feeds from GitHub Releases: androoAGI/starnet-releases)
```

Most bugs are **seam bugs**: emitter → store → renderer. Trace the full path before editing.

### Task-context elicitation (2026-07-16)

Interactive COMMS and messaging-channel tasks pass through one intent layer in `runOnce`. The model
proceeds immediately when context is sufficient; only a materially outcome-changing, non-discoverable
gap may produce one `TASK_QUESTION` with 2–3 choices (two questions maximum for the whole task, with
the second reserved for a newly exposed blocker). COMMS strips the protocol into a natural one-tap
choice; text channels render numbered choices. The answer resumes the same durable Task Brief, survives
reload/restart, and is injected into delegated workers. Task-local answers never silently become global
dossier beliefs; only an identical decision repeated across two completed briefs appears later as
bounded, explicitly weak relationship evidence. Unattended cron and night-shift runs remain unchanged.

Reliability is host-enforced, not prompt-dependent. An attended Task Brief receives two internal controls:
`brief.ask` validates the decision dimension, material reason, research status, 2–3 distinct choices,
recommended default, second-question blocker, and whole-task two-question ceiling; `brief.proceed` stores a
compact settled objective and unlocks consequential tools. Until proceed succeeds, reads remain available for
research but every write/execute tool is rejected before checkpoint or dispatch. A final ask stops the same tool
batch, so a model cannot ask and mutate behind the question. Explicit cancel/pivot replies are routed separately
instead of being learned as answers, terse channel answers resume by durable brief state, and only `done` briefs
can contribute weak relationship evidence. The text `TASK_QUESTION` marker remains a compatibility/UI transport,
not the authority boundary.

Build-mode gestures and onward routing are locked in [DECISIONS.md](DECISIONS.md), “Build mode / conveyors”: SELECT MOVES, THE HAND, SEND TO and the LOOP-only cycle rule.

## How to work here (non-negotiable)

1. **Maintainers:** the internal multi-agent doctrine (operating protocol and skills) is kept
   outside this repository; it wins over anything conflicting in older docs. External
   contributors: a normal fork-and-pull-request workflow is all you need (see
   [CONTRIBUTING.md](../CONTRIBUTING.md)).
2. Many sessions work this repo at once: work on your own branch, never feature-edit the
   integration branch directly.
3. **Gate:** `npm run test:fast` green before merge. The current step lists live in
   `test/fast.list` and `test/http.list`; do not copy changing counts into this orientation.
   Sidecar/route changes also owe the complete `npm run test:http`. Live-app verification via
   `node dev/seed.js --keep` (pre-onboarded workspace, no ceremony) + preview/CDP DOM
   round-trips (canvas screenshots time out — see MISTAKES.md).
4. Read [DECISIONS.md](DECISIONS.md) (locked, don't re-litigate) and
   [MISTAKES.md](MISTAKES.md) (don't repeat) before your first edit.
5. Current work queue: [NEXT.md](NEXT.md).

## Where truth lives (in freshness order)

| Question | Source of truth |
| --- | --- |
| What just happened on trunk | `git log --oneline` + `qa/digests/` merge digests |
| Is trunk green / app healthy | `npm run qa:guardian` · dashboard `qa/STATUS.md` |
| Known/suppressed defects | `qa/KNOWN_ISSUES.md` (fingerprint ledger) |
| Open findings | `node scripts/qa/ledger.mjs --status` |
| Who is working where | `git worktree list` plus the current owner assignments in NEXT.md; a parked tree is not an active claim |
| Current priorities | The current campaign at the top of [NEXT.md](NEXT.md); re-verify old entries against source and customer evidence |

**Doc-trust rule:** any doc older than ~a day is a hypothesis. This project merges many
lanes per day; grep trunk before acting on any doc claim, including this file's.

## Doc map (what to read, what to ignore)

[docs/README.md](README.md) maps the living docs at the `docs/` root, one line per question each
answers. Also living: `qa/{STATUS,KNOWN_ISSUES,QA_STATION,CUSTOMER_JOURNEYS,BUGS}.md`, `INSTALL.md`,
`PRIVACY.md`, `TERMS.md`, `NOTICE.md`, `loops/*.md` (QA crew directives), `scripts/VISUAL_AUDITOR.md`
and `CODE_MAP.md`.

**Historical — do NOT plan from these:** everything in `docs/archive/` (finished plans, handoffs,
audits and dated reports, filed by month under `docs/archive/YYYY-MM/`) and `qa/archive/`. The
2026-07 ground-up and update audits that once drove work are there too.

When in doubt: the newer date wins, the audit beats the plan, and trunk beats both.

## Bottlenecks as of 2026-07-06 (historical — current priorities live in docs/NEXT.md)

Since this list was written: releases are public on `androoAGI/starnet-releases` (every cut since v0.10.x),
the release train signs Windows installers and notarizes both macOS builds, and outside users file issues
and PRs on the public repo. Kept for the reasoning, not as current status.

1. **Everything user-facing is bottlenecked on Andrew's ~1 hour of launch chores** — publish
   the releases repo (updater 404s for the public until then), rotate the dev OpenRouter
   key, support email, updater-key offline backup. No code lane can substitute.
2. **Zero outside users** — the 15-min attended playtest (gate 5) and "10 outside installs"
   have been dodged repeatedly; the audit backlog is now lower-value than 5 real user
   sessions.
3. **Unsigned binaries** — SmartScreen/Gatekeeper kill the install funnel; signing identity
   is the single highest-leverage trust purchase (days 8–30 in the roadmap).
4. **18 unmerged `agent/*` branches** — undecided inventory; each is either value to land
   or noise to delete. Triage list in NEXT.md.
5. **Doc sprawl** (~100 md files, most historical) — since 2026-11-30 the `docs/` root holds only the
   living docs ([README.md](README.md) maps them) and the rest is in `docs/archive/`; keep it that
   way by updating NEXT.md instead of writing new plan docs.
