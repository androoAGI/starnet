---
fingerprint: 4ef0d2a2
slug: chatgpt-plan-image-generate-returns-no-image
title: On the ChatGPT-plan route image_generate returns text and no image
surface: providers
severity: P2
status: open
found: 2026-10-26
lane: op10-register
fix:
origin: customer
report: https://github.com/androoAGI/starnet/issues/157
affected: v0.14.0; macOS Apple Silicon; ChatGPT sign-in as the provider, no separate image key
family: image-route
installer: unverified
recovery: unconfirmed
---

# On the ChatGPT-plan route image_generate returns text and no image

## Symptom

An agent with Studio is asked for one illustration. image_generate fails: "model returned no image (I'm unable to generate an image in this chat because no image-generation tool is available.) - is gpt-image-2 an image-output model?" Nine such calls failed across two batches and no image file was produced.

## Repro

1. ChatGPT sign-in as the only provider, Studio placed.
2. Ask an agent to generate one image.
3. Reported result: a text-only answer and the no-image tool error.
Not reproduced with a real account by this lane. The image tool is covered by test/image.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/157 (2026-10-26) with the exact error and the reporter's read-only notes on the installed tool. They state the observations are historical and that generation was not retried for the report. Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Open. A related change shipped: 3e766df37 (in tag v0.14.2 and later) treats a host that answers with text and no image as a host refusal, tries one more live host, and makes the error name the host instead of blaming the image model. That makes the failure truthful; whether the reporter's account can produce an image on this route at all has not been shown with a real entitlement. No cause is established for this report. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression



## Sibling coverage


