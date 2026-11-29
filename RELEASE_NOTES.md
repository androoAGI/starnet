# StarNet v0.15.5

Turning Full Access on now gives an agent the whole computer, and an agent that 0.15.3 fenced to its project folders gets that reach back. This release also makes the sign-in token ceiling hold for a whole team run, puts quests to work on desktop stations, judges shell commands by the file they run instead of refusing them, opens a large station sooner, and fits the station on a phone.

## Before you update

- **Full Access agents on TRUSTED PROJECT move to THIS COMPUTER, once.** Until 0.15.0, Full Access reached the whole computer. 0.15.3 made TRUSTED PROJECT a fence, and TRUSTED PROJECT is the reach every new agent starts with, so an agent you had put on Full Access without ever choosing a reach began asking for every path outside its folders. On the first open after this update, each agent that has Full Access on TRUSTED PROJECT is moved to THIS COMPUTER. A notice names them and stays in the notifications bell. If you fenced a Full Access agent to its project folders on purpose, pick TRUSTED PROJECT in its dossier again: it stays fenced from then on, also if you open 0.15.4 again in between. The record that the move ran is kept in `agent.roster.reach.json` in the station folder. Agents that ask first, and every other reach, are not touched.
- **Turning Full Access on now also gives the whole computer.** When you turn Full Access on for an agent whose reach is TRUSTED PROJECT, the same single confirmation moves its reach to THIS COMPUTER, and the confirmation says so. To keep a Full Access agent inside your project folders, pick TRUSTED PROJECT in its dossier afterwards.
- **In a group chat, an agent reads only its workspace and your trusted project folders.** A run that a group chat started, or that someone other than the owner started from a chat app, no longer has the whole-computer reach, whatever the agent's own reach is. That holds for your own messages in the group too. Your direct messages and your paired phone keep the agent's full reach.
- **The SIGN-IN TOKEN CEILING now covers a run and the workers it starts, together.** In 0.15.4 each worker started with its own full ceiling. The default is 2,000,000 tokens, so a team run on a subscription sign-in that finished on 0.15.4 can now stop at the ceiling. The stop line names the setting: SETTINGS › APP & BACKUP › Runtime limits (0 = no ceiling). When the shared ceiling is reached, the lead stops with its workers, so it writes no closing summary, and each of their stop lines shows the team's total.
- **Quests now make background model calls.** On a desktop station without a ChatGPT sign-in, the quest refresh never ran in 0.15.4. It now runs on the Overseer's model: once a day; when your goal, an outcome or your feedback changes and the last cycle is five minutes old or more, so dismissing or completing a quest can start a call at that moment; and an hour after the open list empties if anything moved. It proposes at most 3 quests a cycle, goes through your spending limits and the background token ceiling, and makes no call while the station knows nothing about you yet. There is no switch for it in SETTINGS: it stops while the autonomy dial is on WAIT, or with `SKYNET_QUEST_REFRESH=0` in the environment. A call that fails shows only as PAUSED in the quest log.
- **An interrupted run continues on its own once, then asks.** After the first automatic retry, the open chat offers Continue or Leave it. The offer stays until you answer it, also after you switch to another conversation and back. Leave it is remembered in that browser.
- **A second sign-in to the same ChatGPT, Grok or Kimi account is refused** while the first one works. A copy you already stored stays, labelled "same account as account N". If the stored sign-in was refused by the provider or has expired, signing in to that account again is accepted and repairs it.
- **StarNet now checks a sign-in with its provider on its own:** at sign-in, after a token renewal, and when SETTINGS reads the account list, at most once a minute per account. While a provider cannot be reached, its account row reads UNVERIFIED with the reason; the account is still used for runs.
- **A few command shapes that ran in 0.15.4 are refused** for every agent that is not on Full Access with THIS COMPUTER. That includes agents that ask first, on any reach, not only TRUSTED PROJECT. See Full Access and reach, and Shell commands, below. Full Access on THIS COMPUTER skips those checks, as before, and an agent in a SAFE CELL or on REMOTE SSH gets the same answers as in 0.15.4.
- **Audio can now be sent to Mistral, Together or Gemini for transcription** if you hold one of those keys, including voice notes from Telegram or Discord when the local voice engine cannot read a clip. See Mac and voice.
- **On an older macOS (11.0 to 12.2) or an old WebKitGTK on Linux, a banner now says the web engine is too old.** CONTINUE ANYWAY keeps the station working as before. It is remembered until the next version when every part of the app loaded; when a part did not load, the banner says so and shows again at each launch.
- **Coming from 0.15.3 or older?** This update includes everything in 0.15.4. Read the 0.15.4 notes before updating, and the 0.15.3 and 0.15.0 notes if you are coming from before those.

## Full Access and reach

- **One confirmation, wherever you turn Full Access on.** The move from TRUSTED PROJECT to THIS COMPUTER happens from a card's FULL ACCESS choice, the dossier's approval pick and `/yolo on`. STATION GEAR, SAFE CELL and REMOTE SSH are never moved, and turning Full Access off moves nothing. If you decline the confirmation, both the approval and the reach go back to what they were.
- **A card answered FULL ACCESS stops the asking in that same run.** Before, the run that raised the card kept the fence it started with, so each further folder outside its workspace raised one more card until the run ended. Now one card is enough. That run's terminal, tool list and desktop control keep what the run started with; the next run has all of it.
- **A run that outside content started keeps the protected-file floor.** A run started by a webhook, a watched folder or a forwarded message on a Full Access agent can neither read nor write `.env` files (`.env.example` and `.env.local` included) or anything inside `.git` through the file tools; `git` run in the terminal is not affected. The agent's own work is unchanged.
- **Leaving the agent's folders with `cd` or `..` is refused.** That is a command line that walks out (`cd ..`, `cd /tmp`, `cd\X`, `chdir\X`), one that names a folder outside with `..` (`git -C ..`, or `cmake ..` from the project root), or one that would leave the shell outside the agent's folders for the next command. A `..` that stays inside runs: `cd build && cmake ..`.
- **Declining one confirmation lowers only that request.** Saying no to a dialog for one agent no longer takes Full Access from another.

## Shell commands

- **Commands are judged by the file they run.** The second and later commands in a line, `cmd /c`, `powershell -Command`, POSIX backslash escapes and `./script` were refused outright for an agent that is not on Full Access with THIS COMPUTER. They are now judged by the file they would run, and a refusal names the rule and the file.
- **Run a fetched script as its own command.** After `git pull`, `git checkout` of a branch, `git clone`, a `tar` extraction, or a `curl` or `wget` that saves a file, a later command in that same line that runs a script file or a program by its path is refused with "run it as a separate command". On Windows that includes `npm test`; on Mac and Linux `git pull && npm test` runs.
- **More ways out of the agent's folders are closed:** a redirect or a `curl` upload that names a path from the drive root (`\folder\file`), and a network path written in inline code.
- **Mac and Linux: no more refusals from Windows path rules.** The UNC and drive-root rules no longer apply there.
- **Windows 11 26H2: an agent can reach its own dev server again.** The check that a port belongs to the agent's own server failed on that Windows version and refused every one.

## Sign-ins, keys and credits

- **One row and one state per provider account** (GitHub #193). Each account shows as verified, unverified, checking, refused, expired or "same account as N", and a working sign-in no longer reads UNVERIFIED once its provider has answered. A signed-in provider always shows its account row, also with a single account.
- **A Claude Code run on a Claude subscription is not held by the dollar limits.** With more than one Claude Code sign-in, each call is judged by the sign-in that makes it: a sign-in on an API key is held by the dollar limits even when another one is on a subscription. Background work that is not tied to one sign-in (a skill review, the curator) is held unless every connected sign-in is known to be on a subscription.
- **After ADD CREDITS or MANAGE PLAN the STORE re-reads your balance by itself** (GitHub #182), and every place that shows the balance follows. REFRESH updates them too. UNLINK no longer hangs: it gives up after 12 seconds and says so, and it is offered when a link is saved but credits are not live.
- **An Anthropic base URL without `/v1` works** (GitHub #190), whether it comes from `ANTHROPIC_BASE_URL` or was saved with the key. A bare host is asked at `/v1`, and at its root when `/v1` does not answer as the API; another unversioned path is tried as written, then with `/v1`. For the model list, an answer counts as the API's only when it carries a model list, so a gateway that answers `/v1/models` with a page of its own is asked at its root too.
- **Failed checks say what they asked.** A failed key check names the URL it used and where the base URL came from. A failed sign-in, or a run refused for its sign-in, names the provider and the account by its number in SETTINGS, never by email.

## Spending limits and the token ceiling

- **A run stops before the call that would pass the ceiling, not after it.** The ceiling used to be checked only between calls, so the call that crossed it still went out. StarNet now measures the next call first. The stop line says which happened: that the run stopped before its next call would pass the ceiling, or that it used the ceiling. A run's first call always goes out, so a long conversation under a low ceiling is still answered; the ceiling applies from the second call.
- **A run stopped at a token ceiling says so in its notification.** It named PER RUN under SPENDING LIMITS, a dollar limit that does nothing on a subscription sign-in. The notification and the editor integration's note now name SIGN-IN TOKEN CEILING, or UNPRICED MODEL TOKEN CEILING for a model with no price.
- **An unsettled charge older than a day no longer pauses unattended work on the PER DAY limit.** A charge inside the day, and every limit you chose yourself, still pause as before. The old charge stays listed in SPENDING LIMITS until it is settled.

## Quests

- **Quests appear on a desktop station.** The refresh plans on the Overseer's own model. When it cannot run, the quest log says PAUSED and why.
- **One goal, in your own words.** SAVE MY GOAL, "Not quite" to correct a guessed goal, CHANGE MY GOAL, and one goal question in onboarding after the first path. A stated goal earns Commander level only once it is planned in steps; PLAN IT IN STEPS fills that in. A goal you type over a goal that is already planned in steps stays the goal that new quests follow.
- **A quest finishes with I DID IT and what happened.** A proposal that only plans another plan is dropped.
- **HAND TO an agent.** A quest can be handed to an agent. The agent's reply becomes the quest's evidence and waits for your Confirm or Not yet. The card shows the run and the report, and HAND TO is off while a run is working or a report is waiting. Each handed quest gets its own conversation, for that quest and that agent. When COMMS is busy the ask is prepared instead of sent, and it still counts for the quest when you send it from that conversation.
- **A quest tied to a file completes when that file exists,** or when the run wrote a file of the same name in another folder.
- **Dismiss with a reason:** WRONG DIRECTION, TOO BIG, ALREADY DONE or NOT NOW. The next refresh steers away from what you dismissed.
- **Tabs renamed.** NOW is NEXT STEPS (Goal path, Station setup, About you) and HISTORY is TROPHIES. The "All quests" list is gone; every open quest is still in exactly one list.

## Runs, chats and work lines

- **COMMS stays where you put it when a run ends.** When a run finished, COMMS tidied up at once: the tool calls folded under the RUN COMPLETE line, that line moved under the reply and the MY READ card folded away. That moved the lines you were reading, so COMMS seemed to snap back to a spot a little above where you had scrolled. A tidy-up that would move what you are reading now waits until you scroll it out of sight, send your next message or open the chat again. Until then the bottom of COMMS can show up to about two lines of empty space.
- **A group chat's "failed" row says why,** in words you can read. The group header no longer draws an empty portrait frame, and names are separated by dots.
- **A work-line job names the stage working on it** before that stage runs, and after a crash it says which stage it stopped in (GitHub #191). A stage whose job record cannot be saved does not run; a routine's first stage is the exception, and notes the failed save.
- **Web search prefers the engine whose results match the query, and drops ad links.** When no engine's results match well, it returns the best engine's results with a line saying they may be only loosely related.
- **Get Acquainted no longer reopens on every launch** (GitHub #158).
- **A large station can make its recovery bundle** (96 MiB in our test).
- **An agent typing into a Windows app works again** (GitHub #196). Typing waits for the app between characters, about 16 ms each, so 1,000 characters take about 16 seconds. A typing call gets time for its length, up to 5 minutes; if it is still cut short, the error says part of the text may already be in the app.
- **A model request never carries half an emoji.** A lone half is replaced before the request is sent.

## Look and speed

- **The station fits a phone.** In a phone's browser it is one column upright: the top bar, the station view, COMMS and a one-row dock. On its side it is two columns, with COMMS on the right. CREW is a drawer: the CREW tab opens it, and it closes when you tap past it or pick a session. A browser window on a computer, shrunk to phone size, gets the same layout. So does one zoomed far in (a 1280-wide window at 175%) or short and wide (1000 × 420). In the phone layout the pinned widget rails and the CTX and COMMANDER gauges are hidden. On a touch screen, one finger moves the station view and two fingers zoom it. On a phone, AUTO text size is 100%.
- **The window no longer opens with its right side cut off.** A COMMS panel widened in a maximized window opened wider than the app's smaller starting window, which hid the right edge of the top bar, COMMS and the dock until the window was resized. COMMS now fits the window it opens in, takes its saved width back when the window grows, and stays inside the window when the CREW rail is shown, hidden or dragged wider.
- **A holo table no longer goes black when nobody is at it.** Only a computer's screen goes dark when it is idle: consoles, terminals, monitors and arcade cabinets. The holo table, war table, cores, tubes, beacons, jukebox, pinball table and DJ booth keep their art at rest.
- **The agent desk shimmers far less while the station view moves.** On Windows, since the system's web engine (WebView2) updated to version 158, the default agent desk's rims and lamps flickered whenever the view panned or zoomed. A desk of the default size now draws a copy of its art shrunk once to its size on screen, whichever way it faces. No other prop changes.
- **Opening a large station is less frozen.** On a station with 13 agents and 192 sessions, the app was unresponsive for about 10.6 seconds after opening and is now unresponsive for about 8, and a hitch about 16 seconds in is gone.
- **An idle station does less work.** With your hands off, prop loops, the crew's idle wandering and the line loops are drawn at about half the rate (30 a second instead of 60), and each frame costs about a third less.
- **RESUME and the four gate screens take the dashboard look.**
- **A cold start is lighter.** The install check and several Claude Code sign-in checks no longer all run on the page's first load.

## Mac and voice

- **Intel Macs get a voice engine that loads.** The voice engine version changes on every platform to make that possible.
- **Speech can be transcribed with a Mistral, Together or Gemini key.** If you hold one of those keys, audio can be sent to that provider: the mic on a station with no local voice engine and no system dictation, and voice notes from Telegram or Discord and audio from the paired voice device when the local engine is missing or cannot read a clip. A Groq, OpenAI or OpenRouter key is still asked first, as before. There is no switch for the new providers. Gemini cannot take WebM clips, the mic's usual format. When Gemini blocks a clip or cuts its transcript off, the transcription fails and says why.
- **A web engine too old for StarNet shows a banner** (on a Mac it says a newer macOS is needed; on Linux, a newer WebKitGTK). It now also appears when every part of the app loaded, where 0.15.4 said nothing. CONTINUE ANYWAY is offered when the parts the station needs loaded. When every part loaded, the choice is remembered until the next StarNet version; when one did not, the banner says how many loaded and shows again at each launch.

## Known issues

- **COMMS rows can still jump** when something other than a run's end shrinks above them, and in a group chat, which does not have this change.
- **After you change an agent's model, its routine no longer runs its terminal command or script unattended** until you give those permissions again. This is unchanged from 0.15.4.
- **A run's first call is never measured against the SIGN-IN TOKEN CEILING,** and on a Claude Code sign-in neither is a worker's first call, so a run or a team can pass the ceiling by that call before it stops. On any sign-in, an answer longer than any so far in the run can still go over.
- **A worker stopped at the ceiling can show its notification twice.**
- **Opening a large station is still unresponsive for several seconds.**
- **A build that lays a work line and recruits an agent together can say "its work lines are not confirmed yet"** when the line is confirmed a few seconds later. Check Workflow before starting the line.
- **On Mac and Linux, `{ cd build && cmake ..; }` and `if cd build; then cmake ..; fi` are refused at a project root.** `cd build && cmake ..` and `(cd build && cmake ..)` run.
- **The Mac changes in this release were not run on a Mac by us before release,** and the Mac and Linux command rules were checked with the judge in its Linux mode on a Windows PC.
- **The phone layout was checked in a browser emulating a phone, not on a real phone.** A tablet still gets the narrow desktop layout. At HUGE text size, a small phone leaves almost no room for the conversation. On a phone on its side narrower than about 645 px, the ONLINE plate can run out of its bar.
- **After CHANGE MY GOAL over a goal that is already planned in steps, the quest log shows both goals.** New quests and the goal card follow the goal you typed; GOALS and NEXT STEPS keep showing the planned one as YOUR GOAL.
- **After SAVE MY GOAL, GOALS can show an older goal from your profile as YOUR GOAL** (GOAL SAVED · PATH PENDING) while NEXT STEPS shows the goal you saved.
- **While an agent types into a Windows app, the text goes to whichever window is in front.** A typing call can now last up to 5 minutes, so leave that window in front until the agent has finished typing.
- **A voice note transcribed through an OpenRouter key can come back cut short or empty without saying so,** when the model stops at its output limit or blocks the clip. This is unchanged from 0.15.4.
- The known issues in the 0.15.4 notes still apply.
