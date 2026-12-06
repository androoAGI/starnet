---
fingerprint: a2e38783
slug: imported-skill-support-files-reach-agent-base64
title: An imported skill's text support files reach the agent as base64, and edits corrupt or strand them
surface: skills
severity: P2
status: fixed
found: 2026-10-20
lane: op10-register
fix: 0661095d8
origin: customer
report: https://github.com/androoAGI/starnet/issues/145
affected: v0.13.5 (two commits past the tag); Linux; browser mode
family: skill-file-bytes
installer: unverified
recovery: unconfirmed
---

# An imported skill's text support files reach the agent as base64, and edits corrupt or strand them

## Symptom

Text support files of an imported skill package are shown to the agent as base64 strings instead of their text. After an edit the files are written to disk as base64 text, so scripts no longer run. The reporter also found that writing a support file passed its code through secret redaction and corrupted it, that a removed file stayed on disk and kept being delivered, and (in a comment) that a skill shipping a root LICENSE file stayed withheld however often it was approved.

## Repro

1. Import and install a skill with a text file under references.
2. Have the agent view the skill: the support file prints as base64.
3. Edit the skill, then read the file on disk: base64 text.
Pinned in test/skills.roundtrip.property.test.js.

## Evidence

Public issue https://github.com/androoAGI/starnet/issues/145 (2026-10-20) with the code paths. The sweep lane filed the diverged-mirror part the same day as record a36d1b00 (origin audit); this record is the customer's report, which is wider. Filed on 2026-12-02 in the Operation 1.0 register pass; the issue was open with no register record until then.

## Verdict

Source fixed. Source change 0661095d8 is an ancestor of the public v0.15.5 tag (first tag containing it: v0.14.2). One canonical-bytes boundary for skill files: the mirror writes real bytes, views show exact text, write_file stores the file's bytes without the log redactor rewriting code, remove_file removes the file from the mirror, and an untouched install with a root LICENSE digests to its approval. The commit names this issue. The intake notes the reporter's later approval question still needs an answer on the issue. Not verified: any installed build, the reporter's machine, the reporter's retest. installer stays unverified and recovery unconfirmed.

## Regression

Before (record a36d1b00, the same fix): the regression test failed on the lane's base commit with the reference file on disk reading as base64. After: Run by the register lane on 2026-12-02 on trunk e856bc2dd: test/skills.roundtrip.property.test.js (2404 assertions) and test/skills.delivery-scrub.test.js (62) exited 0 with no FAIL line.

## Sibling coverage

{
  "adapters": [
    {
      "target": "text and binary support files",
      "state": "covered",
      "test": "test/skills.roundtrip.property.test.js",
      "scenario": "the byte round trip on every write and read path, including write_file with code and remove_file",
      "gate": "fast"
    }
  ],
  "entrypoints": [
    {
      "target": "skill view, preload and prompts",
      "state": "covered",
      "test": "test/skills.delivery-scrub.test.js",
      "scenario": "skill text is scrubbed where it leaves for a model, not where it is stored",
      "gate": "fast"
    },
    {
      "target": "import through the exchange routes on a real sidecar",
      "state": "blocked",
      "reason": "This lane did not confirm an http test imports a package through the two routes the reporter used."
    }
  ],
  "displays": [
    {
      "target": "Linux browser mode",
      "state": "blocked",
      "reason": "Linux has no official installer in the public release; nothing was run there."
    }
  ],
  "lifecycle": [
    {
      "target": "a save written before the fix",
      "state": "covered",
      "test": "test/skills.roundtrip.property.test.js",
      "scenario": "a mirror holding base64 text from the older code reads as the bytes it encodes",
      "gate": "fast"
    }
  ]
}
