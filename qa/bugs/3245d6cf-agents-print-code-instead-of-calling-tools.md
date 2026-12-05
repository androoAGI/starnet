---
fingerprint: 3245d6cf
slug: agents-print-code-instead-of-calling-tools
title: Agents print code as text instead of calling tools after the first turns; /clear restores tool calls
surface: providers
severity: P2
status: open
found: 2026-11-14
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/187
affected: v0.15.0; Windows; several local Ollama models and several agents (reporter's list)
family: tool-history
installer: unverified
recovery: unconfirmed
---

# Agents print code as text instead of calling tools after the first turns; /clear restores tool calls

## Symptom

In a fresh session an agent calls tools correctly for the first turn or turns. Later turns in the same session answer with code blocks or shell commands as plain text and call nothing. Running /clear makes tool calls work again. The reporter saw it across models and agents and says raising the context window did not move the point where it starts.

## Repro

1. v0.15.0 on Windows with a local Ollama model and an agent that holds files and shell gear.
2. Ask for a task that needs a tool; it runs.
3. Keep asking for tool work in the same session.
4. Reported result: plain-text code instead of tool calls until /clear.
Not reproduced by this lane. A related held-call end is pinned in test/loop-truth.invariant.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/187 (2026-11-14, no diagnostics attached).

## Verdict

Open. A related source change shipped under this issue number: 1efae5338 and its siblings of 2026-11-15 (in tag v0.15.2 and later) make a call the Task Brief gate held stay undone and end the run as incomplete work instead of a prose "done". That is one way an agent could describe work it never ran; it is not shown to be what the reporter saw on local models, where the provider, model and turn count were never captured. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


