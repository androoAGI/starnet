---
fingerprint: 97ba8d0d
slug: anthropic-root-tool-union
title: Anthropic rejects a whole turn when one tool declares a root union
surface: providers
severity: P1
status: fixed
found: 2026-12-25
lane: providers
fix: 9892af24fb60aea0357f059bc1bab38c220349a8
origin: customer
report: https://github.com/androoAGI/starnet/issues/236
affected: StarNet 0.16.0, macOS Apple Silicon, Anthropic with a large MCP catalog
family: tool-schema
installer: unverified
recovery: unconfirmed
---

# Anthropic rejects a whole turn when one tool declares a root union

## Symptom

A user could get an image quote, but the next turn failed with HTTP 400 before the model could use any tool. The rejected tool did not have to be the one the user needed.

## Evidence

The report links the rejection to a root combinator in a deferred tool. The adapter normalized a multi-branch choice to a top-level `anyOf` in `input_schema`. The injected request in test/provider.toolschema.keys.test.js showed the same shape before the fix.

## Repro

1. Advertise an MCP tool with two object branches through the Anthropic provider. Include it in the deferred catalog without revealing it.
2. Inspect the outgoing tool declaration, then replay a streamed call with a property that needs a wire alias.
3. Run `node test/provider.toolschema.test.js` and `node test/provider.toolschema.keys.test.js` for the local cases.

## Regression

Before the change the request exposed the root choice. The registry did not run the tool with wrapped input. After the change the request nests the choice, the registry receives the declared object once, and the next request restores the wire form. These checks use injected responses. Live service acceptance, installation and customer recovery remain unverified.

The branch-only requirements follow the aliases of their enclosing object. A partial argument stream that crosses the loop's size limit stops before dispatch. A completed call at the limit is counted once.

## Sibling coverage

{
  "adapters": [
    {"target":"Anthropic","state":"covered","test":"test/provider.toolschema.test.js","scenario":"Object choices retain required keys, local references and branch types under a single property","gate":"fast"},
    {"target":"Gemini","state":"covered","test":"test/provider.toolschema.test.js","scenario":"Provider-specific wire schema pruning still applies","gate":"fast"},
    {"target":"Moonshot","state":"covered","test":"test/provider.moonshot-schema.test.js","scenario":"Existing union normalization for Moonshot","gate":"fast"}
  ],
  "entrypoints": [
    {"target":"Direct and natively deferred tools","state":"covered","test":"test/provider.toolschema.keys.test.js","scenario":"Streamed input reaches the registry under declared keys. Initial input on a deferred tool is unwrapped in the provider stream.","gate":"fast"}
  ],
  "displays": [
    {"target":"Telegram and COMMS","state":"blocked","reason":"No signed-in client or live MCP service used. The adapter tests stop at the loop and registry."}
  ],
  "lifecycle": [
    {"target":"Next model turn","state":"covered","test":"test/provider.toolschema.keys.test.js","scenario":"History keeps declared arguments and replay restores the wrapper and aliases exactly once","gate":"fast"}
  ]
}
