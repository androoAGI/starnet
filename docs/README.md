# docs/ — the map

The living docs sit at this folder's root. Everything else is history: read it for the reasoning,
never plan from it. **Code is the source of truth**: grep trunk before acting on any doc claim,
including these.

## Start here

| Doc | The question it answers |
| --- | --- |
| [BRAIN.md](BRAIN.md) | What is StarNet, how is it shaped, and where does truth live? (5-minute orientation) |
| [DECISIONS.md](DECISIONS.md) | Which product and engineering choices are locked? Don't re-litigate these. |
| [MISTAKES.md](MISTAKES.md) | Which failures keep recurring, and how do I avoid them? |
| [NEXT.md](NEXT.md) | What is being worked on, and what comes next? |

## Releasing

| Doc | The question it answers |
| --- | --- |
| [RELEASE_READINESS.md](RELEASE_READINESS.md) | Is a version allowed to be cut at all? (RC freeze and soak) |
| [RELEASE_RUNBOOK.md](RELEASE_RUNBOOK.md) | How is a version cut, signed, shipped and rolled back? |
| [CODE_SIGNING.md](CODE_SIGNING.md) | How are the Windows and macOS builds signed and notarized? |
| [STARNET_UPDATES.md](STARNET_UPDATES.md) | How does an installed app find, verify and apply an update? |
| [DOWNLOAD_PAGE.md](DOWNLOAD_PAGE.md) | What does the download page promise? (claims-locked) |
| [RELEASE_NOTES_v1.0.0_DRAFT.md](RELEASE_NOTES_v1.0.0_DRAFT.md) | What will the 1.0.0 notes say? (claims-locked draft) |
| [loop-specs/](loop-specs/) | What do the `t0`–`t5` and `phase4`/`phase5` scripts check? (the scripts read these files) |

## Features and integrations

| Doc | The question it answers |
| --- | --- |
| [CLAUDE_CLI_PROVIDER.md](CLAUDE_CLI_PROVIDER.md) | How does the `claude-cli` brain run a turn and book its cost? |
| [OPENAI_COMPAT.md](OPENAI_COMPAT.md) | How do outside clients start real runs over the OpenAI-compatible `/v1` API? |
| [ACP_EDITORS.md](ACP_EDITORS.md) | How do I drive station agents from an ACP editor such as Zed? |
| [LINE_WEBHOOKS.md](LINE_WEBHOOKS.md) | How does a webhook start a line job, and what does its reply prove? |
| [PLUGINS.md](PLUGINS.md) | How is a plugin built: windows, station code, terminal, kit classes? |
| [COMPUTER_CONTROL.md](COMPUTER_CONTROL.md) | How does native computer control work on Windows? |
| [EXECUTION_BACKENDS.md](EXECUTION_BACKENDS.md) | Where do workbench tools execute: host shell or sandbox? |
| [OVERSEER_HOME.md](OVERSEER_HOME.md) | How does the station orchestrator delegate work? |
| [station-builder.md](station-builder.md) | What can the lead agent change on the floor when asked? |
| [station-creative-example.md](station-creative-example.md) | What does a worked creative station layout look like? (read by a test) |
| [SKILL_MARKET_UPLOADS.md](SKILL_MARKET_UPLOADS.md) | How does a shared skill get from an upload to every station? |
| [DISASTER_RECOVERY.md](DISASTER_RECOVERY.md) | What does a recovery bundle hold, and what does it not protect? |

## Contracts and reviews

| Doc | The question it answers |
| --- | --- |
| [STARNET_BEHAVIOR_CONTRACT.md](STARNET_BEHAVIOR_CONTRACT.md) | What must the interface explain, and where? (the PR template points here) |
| [attachment-taint-security-review.md](attachment-taint-security-review.md) | What does an attachment taint, and for how long? |

## Subfolders

| Folder | What it holds |
| --- | --- |
| [releases/](releases/) | Per-version cut records, soak waivers and change inventories |
| [audits/](audits/), [plans/](plans/), [state-integrity/](state-integrity/), [session-status/](session-status/), [baselines/](baselines/) | Older audits, a plan, integrity notes, session reports and perf baselines |
| [archive/](archive/) | Finished plans, handoffs, audits and dated reports, filed by month (`archive/YYYY-MM/`) |

Art working sets (station remaster sources, industrial textures, prop sprite reviews) live in
[`art/`](../art/) at the repo root, not here. QA's living docs are in [`qa/`](../qa/); its one-off
reports are in [`qa/archive/`](../qa/archive/).

Internal multi-agent doctrine (the operating protocol and its skills) is kept outside this repository.

## Adding a doc

Prefer updating one of the docs above. A new plan or report is history the day its work lands:
file it under `archive/YYYY-MM/` then, and keep this root at 25 files or fewer.
