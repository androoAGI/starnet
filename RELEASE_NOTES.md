# StarNet v0.17.0

StarNet 0.17.0 puts your work, schedules and results in one place and keeps every chat under the agent it belongs to, so you see at once what needs you. Quitting StarNet no longer switches off your schedules, and an update can wait for agents that are still working. Setup, groups, voice and Build Mode are easier to use, and your files are better protected.

### Before you update

- **From 0.16.0:** let your agents finish before you press **Install update**. In 0.16.0, **Wait for agents** only closes the message. It does not wait. If the final save fails, the station stays open so you can retry. Keep that window open until your changes are saved.
- **If you install by hand instead:** quitting 0.16.0 stops your schedules and goals, and they stay stopped after the update. Press **Resume automation** at the top of 0.17.0 to start them again. If only part of it is stopped, the button says **Resume paused**.
- **From 0.17.0 on, quitting no longer stops them.** Nothing runs while StarNet is closed. Your schedules and goals go on when you open it again.
- **Your next update:** in 0.17.0, **Wait for agents** lets active runs finish, holds back new ones, saves a recovery point and then installs. **SYSTEM › UPDATES** names any files the recovery point had to leave out.
- **Crew Access** sets your whole crew in one go. **Check with me** and **Let it work** both ask before risky steps. With **Check with me**, an agent uses what you placed on the station. **Let it work** adds your connected services, plus files and a terminal in the project folders you approved. **Full Access** (called Full Power in 0.16.0) skips routine approvals, so it asks you to confirm twice. It also covers the jobs your agents already run on their own.
- Changing Crew Access no longer turns away-work on. You still set what agents may start by themselves in **SYSTEM › SETTINGS › AUTONOMY**. If a change of access cannot be verified, use **Check again** to read back the current settings.
- **Enhanced** is now the default screen style. It highlights the active crew member, tints the glass and frames the message box. **Classic** keeps the side screens dark. You can switch in **SYSTEM › SETTINGS › LOOK & SOUND**.

### Where things went

- **The keys along the bottom** are now **Crew, Work, Connect and Apps**. **Build** stands over the station. **System** (settings, updates and the field manual) and the bell are at the top right.
- **My Work** and **Automate** are now one **Work** button. Tasks are in **Work › Tasks** and Deliverables in **Work › Results › Files & Reviews**. Schedules and goals are in **Work › Automations**. Ready-made jobs (recipes) are in the **Task library**, at the foot of **Work**.
- **Quests** moved from Work to **Crew**. Notifications and their alert settings are in the bell.
- Services, tools and skills are in **Connect › Abilities**. The Apps tab there is now called **Services**.
- Some things have plainer names. Routines are **Schedules**, goal loops are **Until complete**, the Update Center is **Updates**, kudos are a **thumbs up**, and Full Power is **Full Access**. In **You**, standing orders are **Rules**, pain points are **Challenges**, and stack & tools is **Tools**.
- Windows no longer minimize. Press a window’s key at the bottom to close it, and again to open it. Work keeps your Inbox words and step instructions. Crew, Connect and Apps ask before they drop unsaved changes.
- The **Station dock** setting is gone, because the dock is always there.

### Your first session

- On a new station, **Hold to Awaken** introduces your Overseer. Choose quick setup, or talk through what you want to accomplish. If you are not sure yet, you can try a small first task without making it your goal.
- If you close StarNet during setup, or the page reloads during the connection test, it picks up at the same question with your answers kept. If your model does not answer, your words stay. You can send them again or go on without it.
- Setup suggests the newest models on your provider’s own list, once your key or sign-in has read it. A local model no longer shows another provider’s price or memory size.
- If you already have a station, nothing starts over. A crew conversation opens again with its own agent and model.

### Crew and chats

- **Chats sit under their agent** in **Crew**, on that agent’s own card. Click an agent to fold the chats away. The card still says when one of them works or needs you.
- **A small light shows where each chat stands:** near white for new, gold (it follows your theme) for waiting on you, green for live, red for failed, empty for read. It moves too. It pulses when it needs your approval, blinks like a typing cursor when it waits for your reply, runs while the agent works and splits in two if it failed.
- Point at a chat and press **⋯**, or right-click it, to rename, pin, export, archive or delete it. What needs you is marked at the agent and listed in the bell.
- **Make the panel wide.** Drag the right edge of **Crew**. A wider panel shows the last reply under each chat, with the picture it made. Wider still, every chat is a card beside its agent, and the panel can cover the whole station. **Session Overview** in an agent’s **⋯** menu goes straight to the cards, **Shipped & archived** holds the chats you put away, and **«** brings the short list back.
- **Search every chat.** Search Crew for an agent, a chat title or words in a conversation. Agents, chats and the tasks you handed out are now found in one search. Each result says whose chat it is, archived ones included, and the chat with the name you searched for comes first. While older history is still loading, search says so. In very long chats it searches the newest messages only, and says that too.
- **Rooms.** Choose a room above the crew to see only its agents, chats and work. You can rename a room there too.
- **Your work while you were away** leads with one plain line and the goal it serves. Reports are grouped by date.
- **Plain actions.** Tool steps read as words, such as “Read notes.md” or “Read 2 files, listed 1 folder”. A saved file is shown once, with its size. A finished run is one fold with its steps inside.
- **Approvals** are stated once and say when they lapse, for example “No answer by 6:18 PM: it won’t run”. The key **This session** is now called **This task**, because it always ended with that task.
- **Nothing you typed gets lost.** Words and files you have not sent stay with their own chat, also after you reopen StarNet. If StarNet closed while sending, it says so and puts the words back in the message box. A key StarNet recognises is left out and marked, so paste that again.
- **A question an agent was waiting on** when StarNet closed is still there when you open it again, in the bell and in its chat. If you have two StarNet windows open, you can answer in either one.
- A chat you open again still says when its last reply failed or was stopped, with **Try again**. A chat that got too long offers **+ New chat** with the same agent and project.
- After a crash, the question names the file, command or address it is about, and says when a file may be incomplete.
- When you write “do not remember this”, your message and the reply to it stay out of what your agents learn and out of the recent activity other chats are given. The chat itself is kept.
- **Projects** has a clearer folder list with chat, crew and activity views.

### Groups

- **You choose who replies.** Press the key at the top of a group and pick the lead only, **Everyone in order** (each agent sees the earlier replies) or **Separate answers** (they answer on their own, then the lead compares them in one extra turn). Every reply is a turn on that agent’s own model.
- **Make lead** hands the lead to someone else. As before, type **@** to pick a member, or **@all** for everyone.
- Follow each agent’s progress, jump to new replies, and retry a failed answer even when someone else finishes later. One bad reply no longer means asking everyone again.
- When you turn a chat into a group, its messages come along, or StarNet says how many stay behind.
- A group can use its approved project folder. Each agent keeps its own permissions. If the folder is gone, the group carries on without it and says so.
- Commands, export, rename and Escape work in groups, or say in one sentence why not. Shared photos no longer slow the whole station while a group replies.

### Voice

- **Hold the microphone to talk** and let go to send. A short click still switches it on and off. A quick release or a cancelled hold keeps what you had typed.
- In hands-free voice, approvals understand more ways to say it, such as “yes, go ahead and do it” or “no, don’t run that”. A command is still approved one at a time.
- With spoken replies on, the agent says a short line such as “Checking that now” when it starts looking something up or using a tool.
- What you dictate goes to the chat you started in, even if you open another one meanwhile.

### Work and workflows

- **One simple page for your workflows:** put this week’s material in **Inbox**, keep each agent’s recurring job in **Instructions**, and find the finished result in **Outbox**. The Inbox and each step’s instructions hold up to 2,000 characters. You can require Inbox text before a workflow is run by hand. A workflow with reviews or branches is still changed in Build, through **Route settings**.
- **Set it up for me** now stands under **+ New workflow**. Say in a sentence what it should make, and one short model call writes the steps. Nothing runs yet, and **Undo** brings the empty page back. **Templates** has ready-made ones, a daily news brief, a research and design pair, and the whole task library.
- **Turn into workflow.** Make a finished reply or result into a workflow you can run again. You review it first.
- **No conveyor needed.** A saved workflow runs without belts on the floor. You can add a conveyor later, and StarNet offers to enlarge a room that is too small.
- **Coach a step.** On supported models, choose **Improve**, say what went wrong and press **Draft instructions**. Then press **Test**. The agent gets the same input and only the new instructions, not your chat with it. Compare the two, and choose **Save for future runs**. These tests are text only and count toward your model’s usage. They cannot open files, run tools or deliver results.
- **Test to here** runs the steps from the Inbox up to the one you are on and stops before the Outbox. **Run with tools** is real work: agents can change files or send messages. Choose **Text only** for a preview without tools.
- **View received data** under a step’s **Output** shows exactly what was handed over.
- A long result is now shown and copied whole. Before, it was cut after 12,000 characters without a word. If part of it can’t be shown, or an app has no room for it, StarNet says so. What you say about a result teaches the agent who wrote it, not the one who approved it.
- **When done…** can save finished results to one of your apps, scheduled runs included. Work keeps a copy.
- **Run history** shows what each run was asked, how it ended and what it cost. After a failed or stopped run, **Run again** repeats the same request. A workflow opens at the step where its last run failed, with the reason.
- **Several at once.** Each workflow keeps its own request, and **Stop** ends only that job.
- **No desk, no start.** A job that cannot finish because a step’s agent has no desk in its room no longer starts, so its first steps cost nothing. A notice names the step. **+ Place desk** in Work gives that agent one.
- **Workflows can search and read public pages without a Web dish** (the station piece that gives a room web access) when you run them yourself or on a schedule. One started by a file, a webhook, Gmail, a chat message or another workflow still needs a Web dish or other web access.
- You can let a chosen agent use a room’s Web dish or image equipment. You approve each one.
- A workflow you have not saved yet, and words you typed in its Inbox, are still there after StarNet restarts. If two windows hold different changes, both versions are kept, and you choose which Inbox text to use before it runs.
- Archived workflows stand at the end of the Work list. **Bring back** returns one as it was. **Delete** asks once more.
- Tasks take long instructions and keep them whole. **Keep it** in Files & Reviews says which folder the files went to.
- **Apps › + New app** has a **Quick start** for a results board, and keeps words you typed.

### Schedules, goals and automatic starts

- **Gmail can start a workflow, and so can the chat messages you choose.** Until now Gmail could not, and a chat app could only start one through the agent on its first step. You can add conditions, such as “Subject contains invoice”, so it starts only on what matters. Gmail needs a Google app password and is checked while StarNet runs.
- **Times are read as you write them,** such as “every fri 16h30”, “9am monday” or “2027-01-05 9am”. When a word could change the time and StarNet cannot keep it, such as the name of a month or a time zone, it asks for other words. Before, such a schedule could be saved for tomorrow. **Every weekday** is a choice of its own.
- **Run now is an extra run.** It no longer cancels a one-time schedule that is still waiting, or uses up a repeat.
- **Fewer repeated steps.** A failed scheduled run is not retried automatically once it has changed something. The record says so. If StarNet itself stops during a one-time run, the schedule starts that run again from the beginning, so check what was already done. A job on Antigravity is not started again.
- **A one-time schedule keeps its run** while something holds it back, such as a missing desk, a cost StarNet could not record or a spending limit. It stands in **Needs you** with what to do, and runs once when that is put right.
- A workflow’s schedule goes by the workflow’s name, and its runs sit under the agent that did them. Failed runs of one schedule fold into one row with a count, and leave **Needs you** once the schedule has run well again.
- When you change the steps of a scheduled workflow, StarNet shows the change before the schedule goes on. When you undo a change you made in **Work**, press **Review steps** first.
- Turning scheduling on from an app, a workflow or a saved job says first how many other schedules start with it. A schedule that ran all its repeats says so instead of **Paused**. A run that could not start says why.
- **Goals** pause when StarNet cannot tell whether a step worked, or when the agent is stuck. An interrupted step waits for your review. A step that hangs is stopped while StarNet runs, not only after a restart.
- A computer clock that stood ahead for a while no longer keeps schedules silent or uses up the day’s spending limit.

### Build Mode and the station

- **Drag furniture straight onto the floor.** There are bigger previews and a **Saved** shelf for pieces you star, and the list loads as you scroll.
- **Belts find their own way.** Press **Belt** and drag from one machine to the next. Press **Belt** again to go back to moving things: drag any piece and its belts follow.
- **▶ Test** still has three ways to try a line. **Watch it** is free and runs no agent. **Step through** uses real agents and pauses at every handoff. **Send a real job** goes end to end.
- **Test this step** always uses the last result of the step before it, so test that step first. It no longer has a box for your own text. To try your own text on a later step, use **Step through** and edit what is handed over. Step through cannot finish a workflow that splits to several agents at once or joins again. Use **Send a real job** there.
- Warnings show hidden furniture, blocked paths and machines that aren’t connected.
- **Displays.** Place a screen and choose one of your apps. The room then shows that app at a glance. There are four: desk, wall, command and adaptive. The adaptive one stands on the floor or mounts itself on the back wall.
- **Duty Consoles** are now real desks an agent can work at. Before, they were only decoration.
- Six furnished station looks, six new wall finishes (Hauler, Kiln, Teak, Medbay, Turbine and Liner) and equipment for the outside walls.
- Undo starts after setup, so it cannot take away your new station. It never brings back a deleted agent.
- Two windows that build on one station at the same time keep what each of them added.
- A layout you export in Build Mode keeps all its standard pieces. It names what is left out, such as props you had made.
- Crew sit properly at turned desks and couches. Crew with nothing to do share seats, browse books and use the lounge.

### Models, providers and spending

- **Antigravity** is new, for your Overseer or any crew member. Sign in through the local Antigravity CLI and choose a model from your plan. Goals you set in a chat with **/goal** do not work with it. It can hand work to crewmates on other providers, and its plan limits show in **Usage**. If a job is cut off, StarNet does not start it again. The chat lists what was already done, so you can decide. If Antigravity has no internet or is signed out, StarNet says so and your next message tries again.
- **Newer models.** With an OpenAI key, StarNet suggests GPT-6 Sol and GPT-6 Luna. It tells you before a task starts when a GPT-6 model cannot use tools with a key.
- Pictures with a transparent background, reading a picture and transcribing speech through OpenRouter now ask for models OpenRouter still offers.
- **Settings › AI & Models › Subscriptions** shows each sign-in once, as one row with its account and state. Colour marks what needs you: a limit, a refused sign-in or an expired one.
- **Messages name the account.** When a provider is out of credit or refuses a key, the message says which one, in your chat apps too. An account whose allowance is zero is told so instead of being asked to wait.
- **Per-run limit.** A run now stops before a call that is expected to pass it. A call that costs more than expected can still go a little over. Reading a picture checks your spending limits first too.
- Defaults for new agents can use a model from any provider you connected. The newest key you save always wins. Custom connections check the endpoint and key together, and one whose model thinks before it answers can now be saved.
- The effort level you pick, **Off** included, stays with its agent when you try a model that has no levels and after you reopen StarNet.
- If a provider sends back a broken reply, StarNet asks once more, then tries your fallback model or shows the failure.
- A full weekly Opus or Sonnet limit in Claude Code holds back only the work that runs by itself on that model. Text the model has already read counts for a tenth toward the limits for work that runs by itself.
- When StarNet could not record what a job cost, work that runs by itself waits. Open **Settings › Usage** and say how to count it. The schedule keeps its times.
- After you press **Add credits**, the payment shows by itself. Looking at StarNet credits before you link an account no longer moves your agents to it.
- Money fields read 2,50 as two and a half. What is no clear number is refused, and your limit stays as it was. **Usage** names an agent that reached its own limit.

### Services and chat apps

- **Gmail** is one entry now and connects with a Google app password.
- A service that didn’t connect says why on its own card. The GitHub sign-in code stands in its own window. A chat app’s pairing code stands in the step that asks for it, with a copy key.
- **Messages and files that arrive while an update waits** run after the restart. Webhooks are asked to try again. An album of photos stays one job.
- A folder rule that has handled 5,000 files no longer starts old files again.

### Your files and your safety

- **An agent’s file tools no longer replace a file whose old version isn’t kept.** If the restore point (the copy StarNet saves before a change) is slow, fails or leaves the file out, the old version is copied to **kept-originals** in the agent’s workspace first. If that fails too, nothing is changed. Of each file, the first copy and the newest five stay there. If you change the file yourself in that moment, your change stays. What a command itself changes is not copied.
- **A finished picture or voice clip is saved** even when the project’s restore point is slow. Before, it could be lost with “image_generate timed out after 125000ms”. Pictures made with a ChatGPT plan now get up to four minutes.
- An agent that creates a file no longer overwrites one that appeared in the same moment. Changing one line of an older Windows text file no longer damages its accented letters or the way the file is saved.
- Before you confirm a restore, StarNet says what it undoes. A DaVinci Resolve render is refused if it would replace a file whose old version isn’t kept safe.
- After **E-STOP**, or a stop from your phone, messages you had waiting go back into the message box instead of running. **E-STOP** also takes back messages from your chat apps that were waiting. The chat is told they will not run.
- If the file with your spending limits, your **E-STOP** or your scheduling switch is damaged, StarNet stays on the careful side and says so. If such a file was already damaged in 0.16.0, 0.17.0 can start with automation stopped. Press **Resume automation** when you want it to go on.
- An agent is told its new access as soon as you change it. A tool switch that could not be saved says so and stays as it was.
- StarNet asks before it closes when that would end an agent’s work or lose words it could not save.

### Settings, updates and backups

- Settings, Agent Access, Tools, Skills, Channels, Schedules and the Trophy Case have redesigned controls. Schedules, Usage, Files & Reviews and an agent’s Record now update while they are open.
- The search in Agents, Settings and Abilities finds every card and line on the page and opens the fold it is in. Words you typed and did not save stay when the page redraws.
- **Install anyway** stops only the agents its message named. The automatic update check has one switch, in Settings.
- **Import station** brings your crew back with their names and models, and says who came. Rooms, access, looks, chats, schedules and workflows are not taken from the file. If you pick the wrong kind of backup file, StarNet names the button that takes it.
- A damaged or empty recovery file is called that, and nothing is changed. **Erase everything** finishes before StarNet closes.

### Look and speed

- Rooms have updated lighting, exterior walls and screen reflections. The scenes around the station are redrawn, and the station metal follows your theme.
- StarNet fits laptops and larger text better: **Text size** grows the words more than the frames. Several open windows no longer darken the keys along the bottom.
- **System** and **Schedules** open at once on a station with long conversations. Before, opening them could stop the whole station for several seconds.
- A large station on a busy computer now opens. Before, StarNet could stop at “SAVE REQUEST LOST” every time, because it gave the saved station two and a half seconds to load.

### Also fixed

- In older chats a message could show twice after the station and the page had both saved it. It shows once now.
- Backspace in a long message no longer shrinks the box to one line. A **/steer** note the agent never read is sent next or returned to the box. Undo also takes back the notes of that turn.
- A chat always uses its own agent’s instructions and model.
- When a project folder was deleted, StarNet names the folder and says what to do. A file that disappears while a chat is being removed gives a missing-file message.
- A deleted app’s old chat can’t reach a new app of the same name.
- When you write in the chat of a schedule that has already run, your message and an open approval stay on screen while the agent works.
- Ctrl+P no longer opens an empty print page.
- **For developers:** the sender of a webhook job can cancel it, and a delivery that could not be saved can be sent again with the same key. The terminal setup offers Antigravity, and extra pasted text or an expired answer no longer runs as a command.

### If you go back to 0.16.0

StarNet never offers 0.16.0 as an update. This only happens if you reinstall it yourself. Save a **Recovery bundle** in Settings › App & Backup first.

- The new displays you placed are removed. Your Gmail and chat triggers can be removed too.
- Folder and webhook triggers that use conditions lose them and are switched off.
- Workflows you made in the **Work** window do not show in 0.16.0, and their schedules run there with another workflow’s instructions. Turn those schedules off first. The workflows are there again after you update.
- A schedule you gave images with **Allow images** loses its extra access in 0.16.0 until you review it there.
- Do not count on updating again to bring the rest back.

The help pages on [starnetos.com/docs](https://starnetos.com/docs/) are written for this version, with step-by-step guides for your first workflow, schedules, your crew and working while you are away.
