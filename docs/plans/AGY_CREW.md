# Antigravity crew member — plan (lane agy-crew-1209)

**0.17.0 update, 2026-12-18.** The [current decision](../DECISIONS.md) extends the original crew-only scope below. The Commander can pick Antigravity as Overseer during setup, in Settings or in COMMS. A visible greeting and interview replace hidden generation. The named Overseer can use crew tools in COMMS. Model-only background work stays separate.

Original scope approved 2026-12-09.

## What it is

The user's own installed **Antigravity CLI (agy)** becomes a crew member in the station:

- you talk to it in COMMS,
- other agents hand it tasks,
- it can message other agents back.

It runs on the user's own Google plan, so StarNet books $0 per call. agy does the work with its **own** tools (files, terminal). StarNet shows every step on the station and puts every agy permission ask on its approval card.

**Done means:**

- On a machine with agy installed and signed in, I recruit an Antigravity crew member and ask it in COMMS to do a small file task.
- The station shows its tool calls live, and its permission ask appears on the approval card.
- Approving lets it finish. Denying stops that step.
- USAGE shows its real 5-hour and weekly quota.
- `gate.mjs fast` and `http` are green.

## The rules this must never break (Antigravity terms §6)

Allowed:

- the unmodified agy over its supported interfaces: ACP, headless `-p`, as a tool or subagent,
- extending agy through MCP servers, skills, rules, hooks and plugins.

Banned, and what the code must therefore do:

- **Using agy's sign-in tokens.** Never read, copy, store or relay anything under `~/.gemini/antigravity*`. The user signs in inside agy itself.
- **agy as a "raw model proxy for an external agent loop".** Never strip agy's tools, and never drive it turn by turn as a brain with StarNet's tool results fed back in. Every COMMS message is one prompt to agy's own agent loop, the same way Zed uses it.
- **Spoofing or modifying agy.** Never pass `--override_user_agent_name` or a custom `--cloud_code_endpoint`.
- **Pooling.** One StarNet user means one agy sign-in, and it is never shared across users or cloud runs. The agy crew member is local-only and never runs on StarNet cloud.

## Facts checked on 12-09 (agy 1.5.27 on Andrew's machine)

- `agy acp` is a stdio JSON-RPC ACP server. Its capabilities:
  - `session/new` with client MCP servers,
  - `session/prompt`, `session/cancel` and `session/fork`,
  - `session/request_permission`,
  - `autoReview` metadata on tool calls.
- `agy acp --login` runs the interactive Google sign-in and then exits.
- `agy models` lists the Gemini 4 models (Neon, Carbon, Hydrogen, each at low, medium, high and xhigh), the orchestrators, and Claude Opus and Sonnet 5.5. An unknown model slug is an error with no fallback.
- `agy usage` (also takes `--output-format json`) reports Gemini and Claude/GPT quota in 5-hour and weekly windows, with reset times.
- Modes:
  - `default` asks for every risky tool.
  - `accept-edits`.
  - `plan`.
  - `auto` needs a personal account, a sandbox and Windows 11 24H2, and falls back to `default` when unavailable.
  - `--sandbox` restricts the terminal.
- Headless asks with no client are soft-denied. Under ACP they arrive at the client instead, which is the reason to use ACP over `-p`.
- Prior art:
  - omp/Pi plugin `omp-antigravity-acp-provider` 0.4.0 (ACP, never reads credentials),
  - OpenClaw plugin `antigravity` 0.3.4 (stream-json, `accept-edits`, sandbox on).

## StarNet seams this touches (trunk 96f2878bd)

- `sidecar/acp/core.js` and `serve.js`: StarNet is already an ACP **agent** (for Zed). This lane builds the other side, StarNet as an ACP **client**. Mirror that pure-core / IO-edge split.
- `sidecar/mcp/serve.js` and `bridge-core.js`: StarNet's existing MCP server, which proxies over loopback with the station token. Reuse its transport for a **narrow crew MCP**.
- `sidecar/consentwait.js` and the capability gate: where agy's `request_permission` lands.
- `shared/events.js`: `agent.run.start/end/error`, `agent.token`, `agent.tool_call`, `agent.tool_result` and `agent.waiting` already exist. Add events only, never change existing ones.
- `sidecar/providers/claude-cli-login.js` and `sidecar/breakaway.js`: the pattern for launching a CLI's own sign-in (tethered, outside the job).
- `sidecar/loop.js`: today every run is model turns. The new piece is an **outside-agent run** branch: a crew member whose brain is `agy` hands the whole run to the ACP runner instead of `provider.stream`.

## Andrew's answers (12-09, merged with Antigravity's plan of the same day)

1. **Permissions follow StarNet's existing per-agent reach fence** (FULL POWER = FULL ACCESS):
   - ASK: agy `default` mode plus `--sandbox`, and every ask goes to the approval card.
   - FULL ACCESS + TRUSTED PROJECT: `--sandbox` plus `--add-dir <workspace>` and the blessed project folders (`accept-edits` too if agy's sandbox needs a mode).
   - FULL ACCESS + THIS COMPUTER (`reachesWholeHost`, untainted, not a group): `--dangerously-skip-permissions`, never asks.
   - Tainted, payload-started or non-owner group runs never skip permissions. Unattended asks deny cleanly.
2. **Recruit UI: yes.** ANTIGRAVITY is a crew brain choice, with the model list taken live from `agy models`.
3. **Live test:** one run on a scratch station, only after the fake-agy end-to-end test and both gates are green.

## Added from Antigravity's plan

- **`externalHarness: true` on the registry profile.** Background and aux passes (reflection, quest refresh, summaries, one-shot model calls) must never pick agy as a bare brain.
- **Strip StarNet secrets from agy's child env:** provider keys, the station token and `ANTHROPIC_*`/`OPENAI_*` values. agy gets only what it needs to run.
- **Multi-turn:** one ACP `sessionId` per StarNet stream, sent only the NEW user message (never StarNet's system prompt or tool results), and reset on clear or delete. The first message of a new session (after a restart, twenty quiet minutes, an access or purpose change, or a turn another model had) also carries the recent conversation in words, once and at most 12,000 characters (`sidecar/agy/recap.js`, 12-21; Andrew 12-22: keep it, but never overuse the subscription). A group chat's turn, a workflow's later step and a goal's pass bring all they need, so each has a session of its own that ends with it (a goal's pass also hears what the last pass answered).
- **Repo seams:**
  - new auth routes in `sidecar/routes/agy-auth.js`, classified in `route-authority.census`,
  - the provider id in all three tables (`sidecar/providers/registry.js`, `frontend/app/provider-registry.js`, `src-tauri/src/credentials.rs` `known_provider`),
  - a `website/app` sync, plus `PRIVACY.md` and `docs/DECISIONS.md` lines,
  - ambient IO (`spawn`, `env`, `clock`, `fs`) injected for `lint-determinism`.

## Phases (each one gated and committed)

1. **Spike and host.**
   - Pin agy's real ACP handshake live: `initialize` and `session/new` only, with no prompt, so no model call.
   - `sidecar/agy/host.js`: find the binary (`STARNET_AGY_BIN`), version, `agy models`, `agy usage --json`, and the `agy acp --login` launch through breakaway.
   - `sidecar/agy/acp-client.js`: a pure JSON-RPC client, tested against a fake agy.
2. **Run path.**
   - `sidecar/agy/runner.js` sits under `runOnceCore` for `provider === 'antigravity'`.
   - Map `session/update` to `agent.token`, `agent.tool_call`, `agent.tool_result`, the `agent.reasoning` flag and `agent.run.end`.
   - Route `request_permission` to the consent broker and the approval card.
   - Apply the reach fence, book $0 as `subscription`, file a quota-out as `quota_exhausted`, and make stop kill the process tree.
   - Add the auth routes and the USAGE quota windows through `sub-usage.js`.
   - The orchestrator's `team.dispatch` can hand it tasks.
   - Proved by a fake-agy real-sidecar HTTP test.
3. **Crew MCP and UI.**
   - `sidecar/agy/crew-mcp.js` with a per-run scoped token and the tools `crew.list`, `crew.message`, `crew.dispatch` and `station.memory_search`. It NEVER offers `permissions_respond`, and never sends to a channel without consent.
   - The Settings card (A SUBSCRIPTION YOU HAVE), the recruit/dossier brain choice, the CLI and the website sync.
4. **Proof.** Targeted tests, then `gate.mjs fast` and `http`, then the scratch-station live run on his go.

## Not in this lane

- The AI Ultra sign-in (agent/google-ai-ultra-1208) stays parked and hidden until Google lists StarNet.
- No agy on StarNet cloud, and no agy as a model in another agent's brain slot.
