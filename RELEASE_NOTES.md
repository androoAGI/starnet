# StarNet v0.15.5

Turning Full Access on now gives an agent the whole computer, and an agent that 0.15.3 fenced to its project folders gets that reach back. This release also makes the sign-in token ceiling hold for a whole team run, puts quests to work on desktop stations, judges shell commands by the file they run instead of refusing them, opens a large station sooner, fits the station on a phone, and adds Gemini sign-in with a Google account.

## Before you update

- **Full Access agents on TRUSTED PROJECT move to THIS COMPUTER, once.** Until 0.15.0, Full Access reached the whole computer. 0.15.3 made TRUSTED PROJECT a fence, and TRUSTED PROJECT is the reach every new agent starts with, so an agent you had put on Full Access without ever choosing a reach began asking for every path outside its folders. On the first open after this update, each agent that has Full Access on TRUSTED PROJECT is moved to THIS COMPUTER. A notice names them and stays in the notifications bell. If you fenced a Full Access agent to its project folders on purpose, pick TRUSTED PROJECT in its dossier again: it stays fenced from then on. Agents that ask first, and every other reach, are not touched.
- **Turning Full Access on now also gives the whole computer.** When you turn Full Access on for an agent whose reach is TRUSTED PROJECT, the same single confirmation moves its reach to THIS COMPUTER, and the confirmation says so. To keep a Full Access agent inside your project folders, pick TRUSTED PROJECT in its dossier afterwards.
- **In a group chat, an agent reads only its workspace and your trusted project folders.** A run that a group chat started, or that someone other than the owner started from a chat app, no longer has the whole-computer reach, whatever the agent's own reach is. That holds for your own messages in the group too. Your direct messages and your paired phone keep the agent's full reach.
- **The SIGN-IN TOKEN CEILING now covers a run and the workers it starts, together.** In 0.15.4 each worker started with its own full ceiling. The default is 2,000,000 tokens, so a team run on a subscription sign-in that finished on 0.15.4 can now stop at the ceiling. The stop line names the setting: SETTINGS › APP & BACKUP › Runtime limits (0 = no ceiling).
- **Quests now make background model calls.** On a desktop station the quest refresh never ran in 0.15.4. It now runs on the Overseer's model: once a day, five minutes after your goal, an outcome or your feedback changes, and an hour after the open list empties if anything moved. It proposes at most 3 quests a cycle, goes through your spending limits and the background token ceiling, and makes no call while the station knows nothing about you yet.
- **An interrupted run continues on its own once, then asks.** After the first automatic retry it offers Continue or Leave it, and Leave it is remembered. Unattended work that relied on repeated automatic continues now waits for you.
- **A second sign-in to the same ChatGPT, Grok or Kimi account is refused.** A copy you already stored stays, labelled "same account as account N".
- **StarNet now checks a sign-in with its provider on its own:** at sign-in, after a token renewal, and when SETTINGS reads the account list, at most once a minute per account.
- **Under TRUSTED PROJECT, a few command shapes that ran in 0.15.4 are refused.** See Shell commands below. Full Access on THIS COMPUTER skips those checks, as before.
- **Coming from 0.15.3 or older?** This update includes everything in 0.15.4. Read the 0.15.4 notes before updating, and the 0.15.3 and 0.15.0 notes if you are coming from before those.

## Full Access and reach

- **One confirmation, wherever you turn Full Access on.** The move from TRUSTED PROJECT to THIS COMPUTER happens from a card's FULL ACCESS choice, the dossier's approval pick and `/yolo on`. STATION GEAR, SAFE CELL and REMOTE SSH are never moved, and turning Full Access off moves nothing. If you decline the confirmation, both the approval and the reach go back to what they were.
- **A card answered FULL ACCESS stops the asking in that same run.** Before, the run that raised the card kept the fence it started with, so each further folder outside its workspace raised one more card until the run ended. Now one card is enough. That run's terminal, tool list and desktop control keep what the run started with; the next run has all of it.
- **A run that outside content started keeps the protected-file floor.** A run started by a webhook, a watched folder or a forwarded message on a Full Access agent does not read `.env` files or write inside `.git`. The agent's own work is unchanged.
- **An agent kept to its folders can no longer leave them with `cd`.** A command line that walks out (`cd ..`, `cd\X`, `chdir\X`), or that would leave the shell outside the agent's folders for the next command, is refused.
- **Declining one confirmation lowers only that request.** Saying no to a dialog for one agent no longer takes Full Access from another.

## Shell commands

- **Commands are judged by the file they run.** The second and later commands in a line, `cmd /c`, `powershell -Command`, POSIX backslash escapes and `./script` were refused outright under TRUSTED PROJECT. They are now judged by the file they would run, and a refusal names the rule and the file.
- **Run a fetched script as its own command.** After `git pull`, `git checkout`, `git clone`, `tar` or `curl` in a line, a later script or `npm test` in that same line is refused with "run it as a separate command".
- **More ways out of the agent's folders are closed under TRUSTED PROJECT:** a redirect or a `curl` upload that names a path from the drive root (`\folder\file`), and a network path written in inline code.
- **Mac and Linux: no more refusals from Windows path rules.** The UNC and drive-root rules no longer apply there.
- **Windows 11 26H2: an agent can reach its own dev server again.** The check that a port belongs to the agent's own server failed on that Windows version and refused every one.

## Sign-ins, keys and credits

- **One row and one state per provider account** (GitHub #193). Each account shows as verified, unverified, checking, refused, expired or "same account as N", and a working sign-in no longer reads UNVERIFIED. A signed-in provider always shows its account row, also with a single account.
- **Gemini with a Google sign-in (new).** GEMINI (GOOGLE) in SETTINGS › AI & MODELS signs in with a Google account, with no API key. Read the line on its card before you use it: "⚠ Google's terms name this sign-in from a third-party app as grounds to suspend the account. Since June 2026 Google also refuses personal accounts here (free, AI Pro, AI Ultra). A key under GEMINI carries neither risk." An expired Google sign-in says to reconnect Gemini.
- **A Claude Code run on a Claude subscription is not held by the dollar limits.**
- **After ADD CREDITS or MANAGE PLAN the STORE re-reads your balance by itself** (GitHub #182), and every place that shows the balance follows. REFRESH updates them too. UNLINK no longer hangs: it gives up after 12 seconds and says so, and it is offered when a link is saved but credits are not live.
- **`ANTHROPIC_BASE_URL` without `/v1` works** (GitHub #190). A bare host is asked at `/v1`; another unversioned path is tried as written, then with `/v1`.
- **Failed checks say what they asked.** A failed key check names the URL it used and where the base URL came from. A failed sign-in, or a run refused for its sign-in, names the provider and the account by its number in SETTINGS, never by email.

## Spending limits and the token ceiling

- **A run stops before the call that would pass the ceiling, not after it.** The ceiling used to be checked only between calls, so the call that crossed it still went out. StarNet now measures the next call first. The stop line says which happened: that the run stopped before its next call would pass the ceiling, or that it used the ceiling.
- **A run stopped at a token ceiling says so in its notification.** It named PER RUN under SPENDING LIMITS, a dollar limit that does nothing on a subscription sign-in. The notification and the editor integration's note now name SIGN-IN TOKEN CEILING, or UNPRICED MODEL TOKEN CEILING for a model with no price.
- **An unsettled charge older than a day no longer pauses unattended work on the PER DAY limit.** A charge inside the day, and every limit you chose yourself, still pause as before. The old charge stays listed in SPENDING LIMITS until it is settled.

## Quests

- **Quests appear on a desktop station.** The refresh plans on the Overseer's own model. When it cannot run, the quest log says PAUSED and why.
- **One goal, in your own words.** SAVE MY GOAL, "Not quite" to correct a guessed goal, CHANGE MY GOAL, and one goal question in onboarding after the first path. A stated goal earns Commander level only once it is planned in steps; PLAN IT IN STEPS fills that in.
- **A quest finishes with I DID IT and what happened.** A proposal that only plans another plan is dropped.
- **HAND TO an agent.** A quest can be handed to an agent. The agent's reply becomes the quest's evidence and waits for your Confirm or Not yet. The card shows the run and the report, and HAND TO is off while a run is working or a report is waiting.
- **Dismiss with a reason:** WRONG DIRECTION, TOO BIG, ALREADY DONE or NOT NOW. The next refresh steers away from what you dismissed.
- **Tabs renamed.** NOW is NEXT STEPS (Goal path, Station setup, About you) and HISTORY is TROPHIES. The "All quests" list is gone; every open quest is still in exactly one list.

## Runs, chats and work lines

- **A group chat's "failed" row says why,** in words you can read. The group header no longer draws an empty portrait frame, and names are separated by dots.
- **A work-line job names the stage working on it** before that stage runs, and after a crash it says which stage it stopped in (GitHub #191). A stage whose job record cannot be saved does not run.
- **Web search passes over an off-topic engine and drops ads.** It can return fewer rows than before, or say that every engine was off-topic.
- **Get Acquainted no longer reopens on every launch** (GitHub #158).
- **A large station can make its recovery bundle** (96 MiB in our test).
- **An agent typing into a Windows app works again** (GitHub #196). Typing now waits for the app between characters, so long text types more slowly.
- **A model request never carries half an emoji.** A lone half is replaced before the request is sent.

## Look and speed

- **The station fits a phone.** In a phone's browser it is one column upright: the top bar, the station view, COMMS and a one-row dock. On its side it is two columns, with COMMS on the right. CREW is a drawer: the CREW tab opens it, and it closes when you tap past it or pick a session. A browser window on a computer, shrunk to phone size, gets the same layout. On a touch screen, one finger moves the station view and two fingers zoom it. On a phone, AUTO text size is 100%.
- **The window no longer opens with its right side cut off.** A COMMS panel widened in a maximized window opened wider than the app's smaller starting window, which hid the right edge of the top bar, COMMS and the dock until the window was resized. COMMS now fits the window it opens in, and takes its saved width back when the window grows.
- **A holo table no longer goes black when nobody is at it.** Only a computer's screen goes dark when it is idle: consoles, terminals, monitors and arcade cabinets. The holo table, war table, cores, tubes, beacons, jukebox, pinball table and DJ booth keep their art at rest.
- **Opening a large station is less frozen.** On a station with 13 agents and 192 sessions, the app was unresponsive for about 10.6 seconds after opening and is now unresponsive for about 8, and a hitch about 16 seconds in is gone.
- **An idle station does less work.** It stops redrawing for prop loops, draws the crew's idle wandering and the line loops at the slower still pace, and each frame costs about a third less.
- **RESUME and the four gate screens take the dashboard look.**
- **A cold start is lighter.** The install check and several Claude Code sign-in checks no longer all run on the page's first load.

## Mac and voice

- **Intel Macs get a voice engine that loads.** The voice engine version changes on every platform to make that possible.
- **The mic transcribes with a Mistral, Together or Gemini key.** If you hold one of those keys, your audio can be sent to that provider for transcription.
- **A Mac too old for StarNet's engine sees a banner saying a newer macOS is needed.** CONTINUE ANYWAY appears only when every part of the app loaded.

## Known issues

- **COMMS rows can jump up** when content above them shrinks.
- **After you change an agent's model, its routine no longer runs its terminal command or script unattended** until you give those permissions again. This is unchanged from 0.15.4.
- **On a Claude Code sign-in, a worker's first call is not measured against the SIGN-IN TOKEN CEILING,** so a team can pass the ceiling by that call before it stops. On any sign-in, an answer longer than any so far in the run can still go over.
- **A worker stopped at the ceiling can show its notification twice.**
- **Opening a large station is still unresponsive for several seconds.**
- **A build that lays a work line and recruits an agent together can say "its work lines are not confirmed yet"** when the line is confirmed a few seconds later. Check Workflow before starting the line.
- **The Mac changes in this release were not run on a Mac by us before release.**
- **The phone layout was checked in a browser emulating a phone, not on a real phone.** A tablet still gets the narrow desktop layout. At HUGE text size, a small phone leaves almost no room for the conversation.
- The known issues in the 0.15.4 notes still apply.
