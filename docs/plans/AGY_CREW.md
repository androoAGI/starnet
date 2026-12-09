# Antigravity crew member — plan (lane agy-crew-1209)

Andrew's yes 2026-12-09. Product law updated the same day (starnet-ops 1b6fab7).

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

## Slices (each one gated and committed; verify live before the next)

1. **Detect and sign in.**
   - Find agy (`agy --version`, minimum 1.5) and its sign-in state. `agy usage` working means signed in. Never read agy's files.
   - Add an ANTIGRAVITY row where the other sign-ins live, with three states: not installed (link to Google's install page), signed out (SIGN IN runs `agy acp --login`, tethered through breakaway), and signed in.
2. **ACP client core** (`sidecar/outside/agy-acp-core.js`, pure, tested against a fake agy).
   - `initialize`, `session/new` (cwd = the agent's workspace, `mcpServers` = the crew MCP), `session/prompt`, `session/cancel`.
   - Map `session/update` to station events:
     - message chunk → `agent.token`
     - `tool_call` → `agent.tool_call`
     - `tool_call_update` → `agent.tool_result`
     - plan → the run's step list
   - Spawn edge in `agy-acp-serve.js`. Stop kills the process tree. One agy process per crew member, kept warm while it has a session.
3. **Outside-agent run path.**
   - Crew members with `brain: 'agy'` run through the ACP runner.
   - Book $0 per run with billing class `subscription`.
   - A quota-out error is filed as `quota_exhausted` using agy's own text.
   - When agy is missing or signed out, the run fails honestly and the station never animates work that isn't happening.
4. **Approvals.**
   - `session/request_permission` goes to the consent broker and shows the existing approval card with agy's own tool name and diff. Andrew's answer goes back as the ACP option he picked.
   - Default mode: `default` with `--sandbox`, so agy asks.
   - **His call:** whether FULL ACCESS maps to `accept-edits` or `--dangerously-skip-permissions`.
5. **Crew MCP** (a narrow server passed to agy through `session/new`). Tools:
   - message a crew agent,
   - hand a task to a crew agent,
   - read the task board.

   Everything goes through StarNet's capability gate. It must **never** expose `permissions_respond` or anything else that lets agy approve its own asks, and it gets no channel sends without consent.
6. **Delegation into agy.** The orchestrator's `team.dispatch` can hand a task to the agy crew member, and its result returns like any worker's.
7. **USAGE.** Show the agy quota windows from `agy usage --output-format json`, polled with a TTL and never per message.
8. **Recruit and model pick (NEW UI, needs his yes before building).**
   - "ANTIGRAVITY" as a brain choice where crew brains are picked today.
   - The model list comes live from `agy models`.
   - The crew card shows agy's real mode (ASKS / EDITS / FULL).
9. **Proof.**
   - Gates: `fast` and `http`.
   - A fake-agy end-to-end test.
   - Then, **on his go**, one live run on his own agy (uses his Google quota): file task, approval card, deny path, USAGE numbers, stop mid-run.

## Decisions waiting on Andrew

1. **FULL ACCESS:** does it map to agy `accept-edits` (asks only for terminal commands) or to `--dangerously-skip-permissions` (asks for nothing)? Recommendation: `accept-edits` plus sandbox.
2. **Recruit UI:** "ANTIGRAVITY" appears as a brain choice where crew brains are picked today. This is new UI, so it needs his yes.
3. **Live test:** one run on his own agy, which uses his Google plan quota.

## Not in this lane

- The AI Ultra sign-in (agent/google-ai-ultra-1208) stays parked and hidden until Google lists StarNet.
- No agy on StarNet cloud, and no agy as a model in another agent's brain slot.
