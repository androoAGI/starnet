# Line webhooks

## Choose when a workflow starts

In Workflows, open the automatic starts for the workflow's INBOX. Choose a source, add up to eight conditions and select **All** or **Any**. Comparisons use literal text and ignore case. A missing field fails its condition. With no conditions, every eligible event matches. Conditions run before StarNet creates a job or calls a model.

- **Gmail.** Connect Gmail with an app password in Abilities and use your own model provider on every step. Choose **Watch Gmail** and select the account. For an order brief, match the sender address and a phrase from the order confirmation subject, then give the workflow the task of summarizing requirements. The sender filter alone cannot verify an order. Treat the message as untrusted and verify the order before taking external action.
- **Channel messages.** Choose **Message rule** for a connected messaging app. Filter authorized messages by text, sender ID or chat ID. Rules apply to messages already routed to this workflow. The first matching rule starts one job. While any rule is enabled for this app and workflow, unmatched ordinary messages are skipped. Pause all of them to restore normal chat. Commands and steering a running conversation keep their usual behavior.
- **Folders.** Match the incoming filename, for example with an ending of `.pdf`. Files already in the folder are skipped when the rule is created, resumed, moved to another folder or given other conditions. Each file that arrives after that starts once. A look reads the first 500 files; in a fuller folder a new file can be missed, and the rule says so.
- **Webhooks.** Match body text or a dotted JSON field such as `json.order.status`. For example, set `config.match` to `"all"` and `config.conditions` to `[{"field":"json.order.status","op":"equals","value":"paid"}]`. An authenticated delivery that misses the conditions returns HTTP 200 with `accepted: false` and `ignored: true`.

Gmail checks the Inbox about once a minute while StarNet runs. The first successful check after creating, editing or re-enabling a rule skips existing mail. A new name or hourly limit does not: mail waiting for its turn still starts. Wait for the last check to appear before testing with a fresh message. An unchanged rule resumes from its saved position after restart. Each rule tracks Gmail message IDs for duplicate deliveries. Separate confirmations about the same order can still create separate jobs. Filters on the message body use up to 32,768 decoded characters from the first 256 KiB of the message.

## Send a webhook

Create a webhook in the existing line trigger form. POST to `/api/hooks/<triggerId>` with its secret in `X-StarNet-Hook-Key`, `Authorization: Bearer <secret>`, or the existing `?key=` URL parameter. Authentication happens before the request body is read. A trigger secret does not authorize the station's management API.

A successful request returns HTTP 202 with `jobId`, `streamId`, `durable:true`, and its admission queue position. This confirms that the LineJob is on disk, not that its work has completed. Read `/api/line-jobs/<jobId>` through the authenticated station API for the current result. The job follows the same line, provider settings, spending limits and authority as other trigger work.

Send an optional `Idempotency-Key` containing 1-256 printable characters. The key belongs to this trigger, and the exact request body and content type are bound to it. Concurrent identical requests share one job and replay its accepted response. Changed content under that key returns 409. Another trigger has a separate key scope. Without the header, each POST is a separate delivery.

Accepted keyed responses include `idempotencyExpiresAt` and `idempotencyRetentionHours:24`. The minimum retention window starts when the acceptance response is durably recorded. At that timestamp the completed receipt becomes eligible for pruning by a later new admission; the same key may still replay until pruning occurs. After pruning, reusing its key may create new work. This is the existing request reservation owner's 24-hour cleanup policy. Use a new delivery key for an intentional new delivery. Unfinished reservations with no durable response never expire into permission to repeat work.

A lost response can be recovered only when the original reservation and the exact durable job agree on trigger, reservation identity and payload fingerprint. Missing or conflicting evidence returns 409 and does not create a replacement job. An unavailable or recovered reservation store refuses dispatch. Retry a transient 503 with the same key; do not switch keys merely to bypass an uncertain delivery.

While StarNet waits for running agents before an update, or makes a backup, it takes no new triggered work. A delivery is answered 503 with `Retry-After: 60`, or 429 if the wait began while its body was arriving, and nothing is recorded under its key: send it again. New files stay in their folder, Gmail keeps its saved position and chat messages are kept, so each starts once when the update or backup is over. A job accepted before the wait finishes first.

While automation is stopped, the webhook is off, or its workflow cannot take work, a delivery is answered 409 with the reason. Nothing is recorded under its key: send it again once the workflow can run.

A station restart marks unfinished jobs interrupted. Replaying a known delivery returns the same job identity; it does not restart the paid walk. Queue positions in a replay are the original admission position, not a current progress estimate.

To cancel, use the station-authenticated `DELETE /api/line-jobs/<jobId>`. It stops only that job's actual owner. A queued job settles stopped without a provider call. A running stop returns 202 while the owner unwinds, or 200 once stopped; `stopRequested` does not claim that cancellation has already finished. A finished job remains readable, and an unowned live-looking record returns 409 instead of cancelling unrelated work.

If storage refuses the final job record, the job keeps its existing identity and occupies its queue slot until that record can be saved. Cancellation reports a storage failure while the write still fails. After storage recovers, retrying cancellation saves the same job's stopped result with any work and spend already recorded; it does not run the provider again. Following queued work resumes only after the held job settles. A station restart still applies the interruption rule above.

Disabling or removing a trigger, or pressing E-STOP, withdraws all its waiting work before any terminal write is attempted. This includes an item scheduled to start but not yet adopted by its running hub. A failed write cannot turn that withdrawn identity back into runnable work when automation resumes; its exact cancellation owner remains available to retry settlement. A queued-write failure also does not skip the host's stop of already-running trigger hubs. Folder files withdrawn before dispatch remain unfired and can be admitted by a later intentional scan.

Each admitted LineJob also keeps its host-derived `intakeId`: the INBOX recorded when it entered its line. SEND TO records its selected destination INBOX. Later floor edits do not rewrite an existing job's receipt. Read the full job endpoint for this metadata; list responses are summaries.

Webhook records keep the INBOX observed at their last durable write. Channel bindings and schedules keep an `intakeBinding` observation with `mode: "line"` or `mode: "direct"`, the resolved agent and dock, and a line's identity and INBOX when applicable. These observations do not select an agent, change a model, grant access, or route a later request. The existing routing decision remains authoritative; schedule `runsLine` opt-in and per-agent bot bindings keep their existing behavior. Client-supplied observations are ignored.

Legacy records gain observations through their existing write paths when an active plan proves them. An unknown or unarmed floor produces no observation, never a guessed direct binding. A new channel message refreshes its observation after the one real routing decision; an explicit binding to a different agent is preserved and its stale observation is cleared. Schedule and webhook writes likewise refresh from the current plan. The fields describe those recorded observations, not a promise that the floor has stayed unchanged since then.

## Web search

When a file, webhook, Gmail, chat or another workflow (SEND TO) starts a workflow, a step cannot search the web unless there is a DISH in the room with
its agent's desk (the room its workstation stands in, if that agent has no desk), or the agent has Full Access. The step's
card in the Workflow panel says so and names the room. Pressing Run or a schedule needs no DISH.
