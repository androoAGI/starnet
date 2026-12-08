# StarNet v0.16.0 (draft)

DRAFT 2026-12-07 for the next update after v0.15.5. The scope is frozen at local trunk `809121356`: the
frozen scope `75c3f11c8` plus the release-prep fixes. Version 0.16.0 and both default changes (Codex medium,
reflection on the small model) confirmed by Andrew 12-07.

This file replaces the stale v0.13.5 NOTES_DRAFT.md for this cut (that file stays because
test/workflow-panel-sendto-truth.test.js pins its SEND TO wording). The Update Center opening and the body below
are pasted into RELEASE_NOTES.md (the `release:bump` scaffold) at the cut.

VERIFIED 12-07 against the candidate's code, line by line (two read-only checks, every claim with file:line or commit
evidence, spot-checked; unit tests effort-save-on-agent and reasoning-migration-0125 green). Rules applied: name only
what the code path reaches; no performance figure without an alternating A/B (only GH #194 has one, and it is a
headless seeded profile, so no figure is quoted); issues that stay open (#182, #203, #211) are never called fixed.

## Update Center opening (first 520 characters, shown as plain text)

```
# StarNet v0.16.0

This update makes StarNet easier to find your way around: SETTINGS, ABOUT YOU, the FIELD MANUAL and the dossier are now short lists of cards, and SETTINGS › USAGE shows a calendar of what your agents used. A new COMMS session opens on your active quest, agents can draw pictures in their replies, and your phone can send and see pictures. It also fixes save and loading problems you reported.
```

The phone clause (", and your phone can send and see pictures") stays ONLY if the `starnet-relay` phone app is
deployed with Publish: the live phone app is the 10-02 build (ac17da7ce). Without that deploy, cut the clause here
and the phone bullet below. Re-measure with `String.length` (the unit `frontend/app/updates.js` shortNotes cuts by)
after any edit; it must stay at or under 520, heading and blank line included.

## Release notes body (paste after the opening)

### Before you update

- **Codex now reasons at medium by default.** If you never picked a reasoning level for an agent on a ChatGPT
  sign-in, its runs (routines too) now reason at medium instead of low: steadier work, more of your plan's usage
  per run. A level you picked, low included, is kept.
- **After-run reflection now runs on the smaller model of the same family** when your provider offers one (for
  example Claude to Haiku), and retries once on your main model if needed. `STARNET_AUX_SMALL_REFLECTION=0` turns
  this off. An auxiliary model you chose yourself still wins.
- **Connecting a new Google service is paused.** Google allows an app under review only 100 accounts, and StarNet has reached
  that. Connecting Google Docs, Sheets, Calendar or Gmail (send only) for the first time now says Google blocks the
  sign-in until StarNet passes Google's review, as Gmail and Google Drive already did. A Google service you already
  connected on this computer keeps working and can sign in again. Selected Google files still connects.
- **Going back to 0.15.5 deletes the new floor pieces, for good.** 0.15.5 opens a station this version saved, but
  the first time it saves, it removes every floor piece it does not know: all 359 pieces new in this version, the
  painted work-room desks and the space-room consoles among them. An agent seated at one moves to another desk.
  Updating again does not bring them back. Before reinstalling 0.15.5, save a RECOVERY BUNDLE in SETTINGS ›
  APP & BACKUP. (The app never offers 0.15.5 as an update: this only happens if you reinstall it yourself.)

> EDITOR'S NOTE, do not paste: Proven 12-07 (release-cut-1207 rollback probe, a real page each step): a candidate station with a plain desk, a painted microscope desk (lead seated) and a reactor console kept all three on the candidate; on v0.15.5 the page and the save on disk held only the plain desk, with the lead moved to it; back on the candidate, still only the plain desk. Sessions, routines, sign-ins and receipts went back cleanly (upgrade gate rollback leg 35 HELD / 0 BROKE). Packed saves (GH #207) use the save v7 format 0.15.5 already reads. Evidence: gen-trees/_logs/release-cut-1207/rollback-probe.

### Easier to use

- SETTINGS, ABOUT YOU, the FIELD MANUAL and the agent dossier are now short lists of cards: an icon, a name and one
  plain line, each opening in place. Every setting is still there, under the card that names it. ABOUT YOU is one
  list of nine cards, and the dossier's learning switches sit together in one HOW IT LEARNS card.
- The SPENDING LIMITS tab is now **SETTINGS › USAGE**. It opens on a calendar of the last 20 weeks (runs, spend,
  tokens per day), with SPENDING LIMITS as a card under it. SETTLE and RESUME update the calendar at once.
- Click an empty desk, a workflow bay or a machine that gives agents a power to open **STATION GEAR** and assign an
  agent right there. An occupied desk opens its agent's screen, where CHANGE AGENT does the same.
- CHANNELS now lists StarNet Remote; one click opens SETTINGS › REMOTE to pair your phone.
- A picked reasoning level is saved on the agent, and the dock shows the level its runs actually use.
- DELIVERABLES can be filtered by where the work came from.
- Drag a CREW row (or press Alt+Up / Alt+Down on it) to put your agents in the order you want. COMMS group rows list
  their members in that order, and the order is saved with your station.

### Play

- A new COMMS session opens on your ACTIVE QUEST and its next step: ▶ PLAY starts it, ✓ COMPLETE checks it off,
  NEXT shows another. When a run looks like it finished a quest, COMMS asks you to confirm, and the crew card and
  the floor show the payoff.
- **Learning receipts:** when you correct or rate a reply, COMMS shows what the agent learned (✦ <AGENT> LEARNED,
  with UNDO), and a later run that is briefed with that feedback says **BRIEFED WITH YOUR FEEDBACK**, with FORGET
  on each rule.
- COMMS recaps fold away browser screenshots when a run made real files, and tool steps read as words instead of
  raw code.
- BUILD MODE's QUICK EXPAND adds a lab, bridge, foundry or quarters room in one click.

### COMMS and the phone

- Agents are told to answer first and keep it short. In COMMS an agent can draw a chart or picture in its reply,
  and a finished picture reply reads as a briefing: headline, picture, details folded, then the ask.
- Delegation cards show each worker's portrait with its state lamp.
- Your phone chat can send pictures and see the pictures in a thread (loaded as you scroll).
- A desk reply now streams live to your paired phone (GH #205).
- The COMMS HUD key is a chrome knob, like CREW's keys.

### The station

- Six space rooms (reactor core, life support, airlock, cargo hold, helm, cryo bay) and new painted work rooms:
  name a room (for example REACTOR or CARGO HOLD) and FURNISH it in BUILD MODE. Their painted desks and consoles
  are real workstations. Rooms you already have keep their look until you furnish them again.
- The HUD matches the station's look with one key bar (AGENT CAM, ACTIVITY, CHAT), and an ask waiting on you says
  what it wants and counts down to when it is denied.
- The loading screen shows the STARNET logo with a moving sweep above its one status line.

### Faster

- In the desktop app, the window now opens while StarNet's engine is still starting, instead of waiting for it.
- Lighter on your computer: station art loads only when it is needed, the CRT screen effect is drawn in one GPU
  pass, and typing in COMMS no longer re-lays out the page.
- Opening a long COMMS conversation no longer freezes the page for seconds while its history loads (GH #194).

### Fixes from your reports

- A busy station whose save hit the 16 MiB limit now packs conversation history the station already keeps and
  saves again; if a save is still too large, you get an alert instead of a save that silently stops (GH #207).
- If StarNet credits could not reconnect when the app started, your next run on StarNet credits reconnects them
  first instead of failing, and StarNet's own limit on runs at once is named as such instead of "the provider is
  busy" (toward GH #182).
- A custom OpenAI-compatible endpoint that needs a key (Hermes Agent, for example) now lists its own models using
  the key you typed, instead of reading "catalog offline" (GH #208).
- Startup no longer waits on the keychain's spare-key check, which could leave the desktop app stuck on
  ESTABLISHING LOCAL UPLINK. A startup that still stalls now says which step it is stuck on, and the command line's
  /connect works while the window is on that screen (GH #203).
- A scheduled routine can read station data with no window open (GH #204).
- Asking an agent to E-STOP now stops everything even after scheduling was turned back on, instead of answering
  "already halted".
- Routines: a scheduled run that finished but was not allowed some of its actions now says so, and which ones,
  instead of a green ok.
- The command line (`starnet -p`): Ctrl+C at an approval prompt cancels the run instead of hanging, and each
  approval is asked on its own.
- A pasted key holding a character no request can carry (a curly quote, for example) is now named, with its
  position, when you save it, instead of failing later.
- A NEEDS PROP row names the room and the workstation (GH #192).
- Small local Ollama models get a request that fits them.
- A device sign-in approval is no longer lost when the page stops asking.
- Importing a backup names what the picked file is (a zip, a "._" file, a cut-off copy) instead of "not valid JSON".
- An interrupted run's receipt shows the cost of the calls it finished.
- On Windows, Show in Explorer selects a file whose path has spaces; the Recovery picker finds a station a 0.13
  install left in Windows' packaged-app storage; a GitHub "no permission" answer is said as such instead of
  "unreachable", and GitHub sign-in now asks for the workflow permission; the model picker opens on older
  Safari/WebKit.
