# StarNet v0.16.0 (draft)

DRAFT 2026-12-07 for the next update after v0.15.5. The scope is frozen at local trunk `809121356`: the
frozen scope `75c3f11c8` plus the release-prep fixes. Version 0.16.0 and both default changes (Codex medium,
reflection on the small model) confirmed by Andrew 12-07.

This file replaces the stale v0.13.5 NOTES_DRAFT.md for this cut (that file stays because test/workflow-panel-sendto-truth.test.js pins its SEND TO wording). At the cut, `npm run release:bump <ver> --no-tag` writes a fresh RELEASE_NOTES.md. The
Update Center opening and the notes body below are pasted over that scaffold. Every line marked **[verify]**
names a claim that still owes a "does it do what the notes say" drive on the candidate (release law: name only
what the code path reaches; no performance figure without its A/B). Drop or reword any line that fails its drive.

## Update Center opening (first 520 characters, shown as plain text)

```
# StarNet v0.16.0

This update makes StarNet easier to find your way around: every panel is now a short list of cards, and your usage, limits and station gear are one click away. StarNet also opens faster and stays smoother on big stations. Replies lead with the answer and can include pictures, and your phone can now send and see them. It also fixes the saves, freezes and sign-in problems you reported.
```

The phone clause ("and your phone can now send and see them") stays ONLY if the `starnet-relay` phone app is
deployed with Publish: the live phone app is the 10-02 build (ac17da7ce). Without that deploy, cut the clause
here and the phone bullet below. Re-measure with `String.length` (the unit `frontend/app/updates.js` shortNotes cuts by) after any edit; it must
stay at or under 520, heading and blank line included.

## Release notes body (paste after the opening)

### Before you update

- **Codex now reasons at medium by default.** If you never picked a reasoning level for an agent on a ChatGPT
  sign-in, its runs (routines too) now reason at medium instead of low: steadier work, more of your plan's
  usage per run. A level you picked is kept. **[verify: a stored "low" stays low on an upgraded station]**
- **After-run reflection now uses the small model of the same family.** Turn it back with
  `STARNET_AUX_SMALL_REFLECTION=0`. An auxiliary model you chose yourself still wins. **[verify]**
- **New Google sign-ins are paused.** Google allows an app under review only 100 accounts, and StarNet has
  reached that. Connecting Google Docs, Sheets, Calendar or Gmail (send only) for the first time now says Google
  is blocking it until StarNet passes Google's review, as Gmail and Google Drive already did. A Google service
  you already connected on this computer keeps working and can sign in again. Selected Google files still
  connects. **[verify on a station with one saved Google connection: that one signs in, a second service is held]**
- **Going back to 0.15.5 deletes the new floor pieces, for good.** 0.15.5 opens a station this version saved, but
  the first time it saves, it removes every floor piece it does not know: all 359 pieces new in this version,
  the painted work-room desks and the space-room consoles among them. An agent seated at one moves to another desk.
  Updating again does not bring them back. If you might go back, save a RECOVERY BUNDLE first (SETTINGS › APP &
  BACKUP). **[verify: restoring that bundle on 0.16.0 after a trip to 0.15.5 brings the pieces back; until it is
  driven, say only "save a RECOVERY BUNDLE first"]**

> EDITOR'S NOTE, do not paste: Proven 12-07 (release-cut-1207 rollback probe, a real page each step): a candidate station with a plain desk, a painted microscope desk (lead seated) and a reactor console kept all three on the candidate; on v0.15.5 the page and the save on disk held only the plain desk, with the lead moved to it; back on the candidate, still only the plain desk. Sessions, routines, sign-ins and receipts went back cleanly (upgrade gate rollback leg 35 HELD / 0 BROKE). Packed saves (GH #207) use the save v7 format 0.15.5 already reads. Evidence: gen-trees/_logs/release-cut-1207/rollback-probe.

### Easier to use

- Every panel is a short list of cards: an icon, a name and one plain line, each opening in place. Nothing was
  taken away: every setting is still there, under the card that names it.
- **SETTINGS › USAGE** shows what you have spent on a calendar, beside SPENDING LIMITS. Settling or resuming
  from there updates the calendar at once.
- Click a desk, terminal or prop on the floor to open **STATION GEAR**: see what it is and assign an agent to it
  right there (CHANGE AGENT on a desk's screen).
- The phone row now lives in **CHANNELS**.
- A picked reasoning level is saved on the agent, and the dock shows the level its runs actually use.

### Play

- A quest card with one goal at a time (PLAY / COMPLETE), and room keys. **[verify the exact pieces that
  survived the easy-panel crew card: the crew card is the v0.15.5 card, with no XP bar]**
- **Learning receipts:** when you correct or rate a reply, COMMS shows what the agent learned (✦ LEARNED, with
  UNDO), and a later run that is briefed with that feedback says **BRIEFED WITH YOUR FEEDBACK**, with FORGET on
  each rule.
- COMMS recaps are cleaner.

### COMMS and the phone

- Replies answer first. An agent can draw a chart or a picture right in its reply, and a finished picture reply
  reads as a briefing: headline, picture, details folded, then the ask.
- Delegation cards show each worker's portrait with its state lamp.
- Your phone chat can send pictures and see the pictures in a thread (loaded as you scroll).
- The COMMS HUD key is a chrome knob, like CREW's keys.

### The station

- Six space rooms (reactor core, life support, airlock, cargo hold, helm, cryo bay) and work rooms of every
  shape, furnished as densely as their concept paintings, with painted desks as real workstations.
  **[verify: how a user reaches them in the builder, and what an existing station sees without rebuilding]**
- The HUD wears the station's own look; held asks say what they need and when.
- A new boot screen with the STARNET wordmark and one status line.

### Faster

- StarNet's window opens while its engine starts, and the page names what it is waiting on.
  **[verify figure: lane measured cold window 23 s → 2.6 s, usable screen 8.6 s → 6.5 s on Andrew's machine;
  quote only if the A/B is in the cut record, else drop the numbers]**
- A performance overhaul across art loading, the CRT picture and the panels (big stations stay smoother).
  **[no figures without an A/B]**
- A long session no longer freezes the page while it loads (GH #194).

### Fixes from your reports

- A station whose save reached the 16 MiB limit packs it and saves again (GH #207).
- A funded StarNet credits account heals itself instead of reading empty (GH #182).
- A custom endpoint keeps its key (GH #208). Uplink startup watch (GH #203). **[verify each line against what
  the fix covers; never imply more]**
- E-STOP engages on a partly halted station.
- Routines: a fire that finished but was refused some actions no longer reads as a plain green; a routine says
  it runs one agent alone.
- The command line: Ctrl+C at an approval prompt cancels the run, approvals are asked one at a time.
- Desktop: a keychain that is briefly locked no longer makes StarNet forget a saved key until restart; a key with
  characters the key store refuses is refused on every path.
- While Google's new-user cap is full, StarNet says so instead of failing a new Google sign-in.
- Windows reveal, MSIX recovery, the GitHub 403 message, the WebKit picker and more from the 0.15.5 intake.

### Not in this update

Branches still waiting on a decision (agent connects, the dossier one-place condense, marketplace hardening,
remote SSH fixes, CLI ask wording) are not in this release.
