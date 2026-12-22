---
fingerprint: a6c4226f
slug: a-finished-chatgpt-image-is-lost-when-the-folder
title: A finished ChatGPT image is lost when the folder's restore point is slow
surface: providers
severity: P1
status: fixed
found: 2026-12-22
lane: agent/image-save-1222
fix: ab452ab52
origin: customer
report: Whop support message, 2026-12-20 (private; no public issue)
affected: macOS, StarNet build not stated; ChatGPT sign-in image route. Reproduced on v0.16.0 source
family: image-route
installer: unverified
recovery: unconfirmed
---

# A finished ChatGPT image is lost when the folder's restore point is slow

## Symptom

An agent on the ChatGPT connection is asked for one transparent illustration in a project. Three attempts each end "tool image_generate timed out after 125000ms. Its effect is UNKNOWN", the last one logged as a 245 second step. No PNG appears in the project folder. A similar image had worked earlier in about 102 seconds.

## Repro

1. Real registry and real image_generate from v0.16.0, ChatGPT-plan route, fake clock.
2. The provider answers with a finished PNG after 40 s; `ctx.checkpointMutation` (the folder's restore point) takes 300 s.
3. The tool answers at 245 s: "timed out after 125000ms", one render made, no file. The same numbers come out of a 95 s render.
4. Controls: a 100 s render with a 2 s restore point succeeds at 102 s. A render that is itself too slow fails differently, at 110 s, with "This operation was aborted".

`node test/save-first.test.js` runs step 2 and its siblings.

## Evidence

- v0.16.0 `sidecar/tools/builtin/image.js` called `jail.resolveInside(aid, rel, { scope: 'write', ctx })` only after the provider had answered. `sidecar/run-paths.js:96` (`checkpointResolvedRoot`) takes the restore point there and pauses the tool's clock for up to `CHECKPOINT_HOLD_MAX_MS` (120 s), so a stuck one gives 125 + 120 = 245 s and the bytes are dropped.
- The reporter's two numbers match that path exactly, whatever the render time. Not proven on the reporter's machine: no diagnostics were read, and what made that restore point slow (a large project folder, or a size sweep of its history) is not known.

## Regression

Before: `test/save-first.test.js` on the old source fails its first case with "timed out after 125000ms" and "expected 40, got 245". After (branch agent/image-save-1222): the folder is proven before anything is sent, the restore point runs beside the render, a new file never waits for it, and an existing file whose restore point is still running is left alone while the picture goes beside it. ChatGPT-plan renders get 240 s in place of 110 s.

## Sibling coverage

{"adapters":[{"target":"ChatGPT plan image route","state":"covered","test":"test/save-first.test.js","scenario":"finished render with a stuck restore point is saved","gate":"fast"},{"target":"OpenRouter and OpenAI Images routes","state":"covered","test":"test/image.test.js","scenario":"same save path, request and saved bytes","gate":"fast"},{"target":"voice_generate","state":"covered","test":"test/save-first.test.js","scenario":"finished clip with a stuck restore point is saved","gate":"fast"}],"entrypoints":[{"target":"run host with a real sidecar","state":"covered","test":"test/transparent-image.e2e.test.js","scenario":"image generated and saved through a seeded sidecar","gate":"http"}],"displays":[{"target":"macOS installed app with a real ChatGPT sign-in","state":"blocked","reason":"This Windows source session has neither the reporter's Mac nor an installer with the change."}],"lifecycle":[{"target":"restore point that fails outright","state":"covered","test":"test/save-first.test.js","scenario":"a failed restore point stays fail-open","gate":"fast"},{"target":"fs.write with a restore point past two minutes","state":"blocked","reason":"Unchanged by this repair: a file write still fails after the hold; it has spent nothing and can be retried."}]}

## Verdict

Fixed in source by ab452ab52, for 0.17.0. Re-run on the joined branch 2026-12-22: `test/save-first.test.js` fails on the old image.js with "expected 40, got 245" and passes with the fix. Not proven with a real ChatGPT account, on a Mac or in an installed build, and the customer has not confirmed it.
