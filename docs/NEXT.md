# NEXT — the engineering queue

Work that is wanted but that no lane has started. Keep it short: one line per item, newest at the bottom of
its section, and delete the line when a lane picks it up (the lane's own status lives with the lane, not here).
The journal this file used to hold is in `docs/archive/2026-12/NEXT-journal-to-2026-12-02.md`.

## Code structure (one domain per lane, never a big-bang refactor)

- `sidecar/index.js`: move routes out by domain into `sidecar/routes/<domain>.js`, starting with the regions that conflict most. The http-body and file-response extractions show the pattern. Done when index.js is under 20k lines and falling.
- `sidecar/` (flat) and `test/` (flat): one scripted move into domain folders during a quiet window. A script rewrites the files, the require paths and the fast/http lists, and the result is gated once.
- The 10–13k-line frontend files: extract by feature whenever a lane touches them. The no-build model, with scripts loaded in order, stays.
- An env registry: one module listing every `process.env` name with a line on what it does, and a fast test that fails on a name that is not in it.

## Repo weight

- `website/app` is a tracked copy of `frontend/` (about 1.4 GB), so every fresh worktree is a 3.4 GB checkout. Serve or build the website's app from `frontend/` instead of tracking a second copy (touches the release pipeline: needs the owner's go).

## Release verification

2026-12-19 - watch-lines-1219 landed locally at 2fa75faba with 2,036 fast checks green. Hold the separate Work editor and required input design for review. Before release, verify that removing the final step or opening older history never shows its delivery as another agent’s reply. Repeat Guardian and installed checks on the final candidate.

2026-12-19 - agy-lead-1218 landed at 030749eea with Guardian 7/7 and local Windows smoke 9/9. Verify Apple Silicon onboarding, startup and spend recovery, managed balance recovery, signed upgrades and a human first run before release.
