# StarNet v0.17.0

StarNet 0.17.0 brings a new first meeting with your Overseer, redesigned station controls and a dated timeline in Comms. You can give your crew a job in one Inbox, coach a step from its output and test the revision before saving it. Returning users can pick up their existing station without repeating completed setup.

### Before you update

- **From 0.16.0:** let your agents finish before you press **Install update**. In 0.16.0, **Wait for agents** only closes the message. It does not wait. If the final save fails, the station stays open so you can retry. Keep that window open until your changes are saved.
- **If you install by hand instead:** quitting 0.16.0 stops your schedules and goals, and they stay stopped after the update. Press **Resume automation** at the top of 0.17.0 to start them again. From 0.17.0 on, quitting no longer stops them.
- **Your next update:** in 0.17.0, **Wait for agents** lets active runs finish, holds back new ones, saves a recovery point and then installs. **SYSTEM › UPDATES** names any files the recovery point had to leave out.
- **Enhanced** is the default screen style. It highlights the active crew member, tints the glass and frames the message box. **Classic** keeps the side screens dark. The new bars, dock and windows are the same in both. Smaller screens give more space to the conversation.
- A workflow test can use your selected provider and its usual allowance. Review the model, tools and destination before you test or schedule a change. A model change can require fresh permission to run unattended.
- **Crew Access** sets your whole crew in one go. **Check with me** asks before anything sensitive and keeps agents to what stands on your station. **Let it work** also opens your project folders. **Full Access** asks you to confirm in the panel, then once more in a window that lists what changes. Crew Access leaves Autonomy and paused schedules alone. **Full Access** also covers the jobs your agents already run on their own. If a change cannot be verified, use **Check again** to read back the current settings.

### Where things went

- **My Work** and **Automate** are now one **Work** button. Tasks are in **Work › Tasks** and Deliverables in **Work › Results › Files & Reviews**. Schedules and goal loops are in **Work › Automations**, where goal loops are called **Until complete**. Ready-made jobs (recipes) are in the **Task library**, at the foot of **Work**.
- Chats sit under their agent in **Crew**, on that agent’s own card. A square light shows where each chat stands: near white for new, your station's second colour for waiting on you, green for live, red for failed, empty for read. It moves too: it pulses when it needs your approval, blinks a typing cursor when it waits for your reply, runs while the agent works and splits in two if it failed. Click an agent to fold its chats away. Its card still says when one of them works or needs you. An agent you have neither opened nor folded shows just what is running, what waits on you and the chat you are reading. Point at a chat and press **⋯**, or right-click it, to rename, pin, export, archive or delete it. Press the search box above them to see every chat in one list. What needs you is marked at the agent and listed in the bell at the top right.
- Drag the right edge of **Crew** to see more of it. A wider panel shows the last reply under each chat, with the picture it made. Wider still, every chat is a card beside its agent, and the panel can cover the whole station. **Session Overview** in an agent’s **⋯** menu goes straight to the cards, **Shipped & archived** above them holds the chats you put away, and **«** brings the short list back.
- **Quests** moved from Work to **Crew**. Notifications and their alert settings are in the bell.
- Windows no longer minimize. Press a window’s dock button to close it, and again to open it.
- **Test this step** uses the output of the step before it, so it no longer has a text box of its own. To try your own text on a later step, use **Step through** and edit what is handed over.
- The **Station dock** setting is gone, because the dock is always there.

### Your first session

- On a new station, **Hold to Awaken** introduces your Overseer. Choose quick setup or talk through what you want to accomplish. If you are unsure, you can try a first task without making it your standing goal.
- On an existing station, a crew conversation reopens with its own agent and model. Your profile and dock progress stay with the Overseer. If you close StarNet during setup, or the page reloads during the wire test, it picks up at the same question with your answers kept. If your model does not answer, your words stay and you can send them again or go on without it.

### Find a conversation

- Search Crew for an agent, chat title or words in a conversation. Select a result with the mouse or keyboard. Search also finds the task you handed to a crew member, and opens it in the conversation that requested it.
- If some saved history is still loading, search says so. Results update as those chats arrive. Search covers every agent and their archived chats, and each result says whose chat it is. If you selected a room, only that room is searched, and the heading names it.
- The chat with the name you searched for comes first, then the chats that mention it.
- In older chats a message could show twice after the station and the page had both saved it. It shows once now, and the instructions StarNet hands to the next step of a workflow read “Step 2 of the workflow” instead of a wall of text.
- Comms groups consecutive reports from your time away by date. Long previews end at a sentence or word. Expand an action to see what happened.
- Words and files you have not sent stay with their own chat. They are still there after you reopen StarNet. A key StarNet recognises is left out and marked, so paste that again.
- Tap the open Work, Crew, Connect or Apps button again to close it. Work keeps your Inbox words and step instructions. Crew, Connect and Apps ask before they drop unsaved changes. Long notifications fold behind a short summary. An agent’s desk shows what a delivered file is for in words, with the step’s details folded below.
- Voice input handles a quick release or a cancelled hold while the microphone is getting ready. Cancelling a take preserves what you typed. Voice features depend on microphone permission and your configured speech service.

### Talk to your crew

- In a group, **Lead** keeps one agent in charge of replies. Choose **Discussion** to hear everyone in order, or **Independent** to get separate answers followed by a comparison from the lead. These modes use one turn per member, plus a turn for the comparison in Independent mode. Type **@name** to ask just one member.
- The effort level you pick, OFF included, stays with its agent when you try a model that has no levels and after you reopen StarNet.
- After **E-STOP**, or a stop from your phone, messages you had waiting go back into the message box instead of running.
- A chat you open again still says when its last reply failed or was stopped, with **Try again**. That holds for work you started from your phone or a terminal too. One you branch off a group says which agent gave each reply.
- When you write “do not remember this”, your message and the reply to it stay out of what your agents learn and out of the recent activity other chats are given. The chat itself is kept.
- Choose **Make lead** in the agent list. Follow each agent’s progress, jump to new replies and retry a failed answer even when someone else finishes later.
- Group chats can use their approved project folder. Each agent keeps its own permissions. Share files up to 8 MiB each, including screenshots for models that support images.

### Build and run work

- Place computers and displays in rooms, assign an agent to a Duty Console and follow a job across its workflow steps. Existing conveyor workstations and saved schedules carry forward.
- In Work or Build Mode, put this week’s material in **Inbox** and keep each agent’s recurring job in **Instructions**. Review the destination before a manual run. You can require Inbox text before a workflow is run by hand. Schedules start without it.
- On **+ New workflow**, say in a sentence what it should make and press **Set it up for me**. One short model call writes the steps. Nothing runs yet, and **Undo** brings the empty page back. **Templates** has ready-made ones: one agent, research and write, or a chain of four steps.
- Workflows you archive stand at the end of the Work list. **Bring back** returns one as it was. **Delete** asks once more. Under **•••**, **Run history** shows what each run was asked, how it ended and what it cost. After a failed or stopped run, **Run again** repeats the same request.
- A workflow’s finished result is shown, copied and saved whole. Before, it was cut after 12,000 characters without a word. Where only a part can be kept, StarNet says so. What you say about a result teaches the agent who wrote it, not the one who approved it.
- Open **Output** to see a step’s reply and recorded files. **View received data** shows the handoff. **Outbox** shows the final delivery. Opening the last step from there keeps that delivery selected, even if you have since tried a test.
- **Test to here** lets you review the steps before you choose **Run with tools**. The team works from the Inbox through that step and stops before Outbox delivery. A finished test is marked **Tested** in Files & Reviews. Live tools can still change files or send messages. Choose **Text only** for a preview without tools.
- Workflows can search and read public pages without a Web dish. That research uses a temporary, signed-out browser when the agent lacks an existing browser grant. Saved sign-ins, connected accounts and actions such as sending messages still require their own access. This covers workflows you run yourself or on a schedule. One started by a file, a webhook, Gmail, a chat message or another workflow still needs a Web dish or other web access. Disabled tools, approval prompts and schedule limits still apply.
- Build Mode loads the visible part of the furniture list as you scroll. The Inbox and Outbox artwork and the Instructions typeface now use the same assets in Work and Build Mode.
- On supported models, choose **Improve** to tell the agent what went wrong. Draft new instructions, use **Test cold** to try them without the coaching conversation, then compare and save. These previews use text and model quota. They cannot open files, run tools or deliver results. Use **Run** to check actual files or work with Antigravity.
- Build Mode’s **Watch it** previews the selected line without running agents. **Step through** uses real agents and pauses at handoffs. A real job can use tools and deliver work.
- In Build Mode, press **Belt** and drag from one machine to the next. The belt finds its own way. Press **Belt** again to go back to moving things: drag any piece and its belts follow. A belt leaves a machine by its side, so a moved workstation no longer looks cut off.
- A workflow you have not saved yet, and words you typed in its Inbox, are still there after StarNet restarts. If two windows hold different unsaved changes to one workflow, both versions are kept. If two windows hold different Inbox text, you choose which one to use before it runs. When this computer has no room left to keep unsaved work, Work says so and StarNet asks before it closes.
- A workflow’s schedule goes by the workflow’s name, and its runs sit under the agent that did them. If a schedule has its own request, Schedules and the change review show it. When you change Step 1, you choose whether to keep it. If you undo a change to a scheduled workflow you made in **Work**, its schedule waits until you open the workflow there and press **Review steps**. A one-time schedule keeps its run while something holds it back, such as a missing desk, a charge to settle or a spending limit that is reached. It stands in **Needs you** with what to do and runs once when that is put right. If StarNet stops during a one-time run, the schedule starts it again by itself, and opening its chat no longer does the work a second time. A schedule that ran all its repeats says so instead of **Paused**. A run that could not start says why. A failed run leaves **Needs you** once its schedule has run well again or was deleted.
- A job that cannot finish because a step’s agent has no desk in its room no longer starts, so its first steps cost nothing. This covers schedules, messages and jobs you send from the Inbox. A notice names the step. The schedule stays on and runs once the desk is there. If a workflow hands copies to several branches, every branch needs its desks.
- Turning scheduling on from an app, a workflow or a saved job says first how many other schedules start with it.
- Times you type for a schedule are read as you write them, such as “every fri 16h30”, “9am monday” or “2027-01-05 9am”. When a word could change the time and StarNet cannot keep it, such as the name of a month or a time zone, it asks for other words and shows an example. Before, such a schedule could be saved for tomorrow. “9am mon-fri” is every weekday, and “nightly at 9” is nine in the evening. A one-time schedule you change to a repeating one now repeats.
- Start a workflow on a schedule or from a configured event. Work distinguishes a result that has been delivered from one that still needs your review.
- When spending records are incomplete, affected unattended runs wait for reconciliation. A refused interval stays on its original schedule instead of drifting with each delay. Token counts for unattended work count cached text at a tenth.
- A finished picture or voice clip is saved even when the project’s restore point is slow. Before, it could be lost with “image_generate timed out after 125000ms”. Pictures made with a ChatGPT plan now get up to four minutes. When a file of that name can’t be kept safe first, the new one is saved beside it, for example as fox-2.png.
- An agent’s file tools no longer replace a file whose old version isn’t kept. If the restore point is slow, fails or leaves the file out (one your .gitignore lists, for example), the old version is copied to **kept-originals** in the agent’s workspace first, and if that fails too, nothing is changed. Of each file, the first copy and the newest five stay there. If you change the file yourself in that moment, your change stays. A command waits for a restore point that is still running, and says on its first line when none could be made or how old the newest one is. What a command itself changes is not copied. Changing one line of an older Windows text no longer damages the accented letters in the rest of it.

### Around the station

- Several open windows no longer darken the keys along the bottom.
- Settings, Agent Access, Tools, Skills, Channels, Schedules and the Trophy Case have redesigned controls. Review agent access and model choices before restarting unattended work. Schedules, Usage, Files & Reviews and an agent’s Record now update while they are open. Usage names an agent that reached its own limit. Finished scheduled and overnight work shows on the agent’s desk screen and in the folded HUD.
- **Settings › AI & Models › Subscriptions** shows each sign-in once, as one row with its account and state. Colour marks what needs you: a limit, a refused sign-in or an expired one. Looking at StarNet credits before you link an account no longer moves your agents to it.
- Rooms have updated lighting, exterior walls and screen reflections. The station metal follows your theme. Displays can mount on the wall or stand on a pedestal.
- OpenRouter model choices use provider model names. Custom connections check the endpoint and key together. The newest key you save always wins. You can choose Antigravity as your Overseer during setup, in Settings or in COMMS. Sign in through the local Antigravity CLI and choose a model from your plan. Your Overseer can hand work to crew members on other providers. Their usual access and costs apply. A full weekly Opus or Sonnet limit in Claude Code holds back unattended work on that model only. Background planning and `/goal` in a chat need a separate model. A goal you start in Work › Automations can use Antigravity. Each pass is a session of its own, so it stays small. If an Antigravity job is cut off, StarNet does not start it again. The chat lists what it had already done, so you can decide. When Antigravity starts a new session in a chat, for example after a restart, StarNet gives it the recent messages of that chat. That recap is kept short to save your plan’s allowance.
- **System** and **Schedules** open at once on a station with long conversations. Before, opening them could stop the whole station for several seconds, and a message sent in that moment waited too.
- The search in Agents, Settings and Abilities finds every card and line on the page, opens the fold it is in and closes it again after. Words you typed and did not save stay when the page redraws.
- A large station on a busy computer now opens. Before, StarNet could stop at “SAVE REQUEST LOST” every time because it gave the saved station two and a half seconds to load.
- During setup, a local model no longer shows another provider’s price or memory size.
- Setup suggests the newest models on your provider’s own list. The OpenAI card no longer suggests GPT-5.5. With an API key it suggests GPT-6 Sol and GPT-6 Luna, and StarNet tells you before a task starts when a GPT-6 model cannot use tools with a key.
- Crew search, Build Mode and the Apps window fit smaller displays and larger text. If a provider sends back a broken reply, StarNet asks once more, then tries your fallback model or shows the failure. In Schedules, you can see when a model change has paused unattended access and review the grant.
- After you press **Add credits**, the payment shows by itself, also when an agent spends while you pay.
- Fields for an amount of money read 2,50 as two and a half. What is no clear number is refused, and your limit stays as it was.
- **Import station** brings your crew back with their names and models, and says who came. Access, looks and chats are not taken from the file.
- Two windows that build on one station at the same time keep what each of them added.
- If closing the StarNet window would end an agent’s work, StarNet asks first.
- A question an agent was waiting on when StarNet closed is still there when you open it again, in the bell and in its chat. If you have two StarNet windows open, you can answer in either one. The answer goes to the agent that asked and starts no second job.
- If the file with your spending limits, your **E-STOP** or your scheduling switch is damaged, StarNet stays on the careful side and says so. Workflows and work that starts by itself wait until you save your limits again. An **E-STOP** stays on, and scheduling stays off until you turn it on. If such a file was already damaged in 0.16.0, 0.17.0 can start with automation stopped. Press **Resume automation** when you want it to go on.
- A computer clock that stood ahead for a while no longer keeps schedules silent or uses up the day’s spending limit.
- When a workflow’s or a schedule’s project folder was deleted, StarNet names the folder and says what to do.
- A group chat in an **EXPORT AGENT** file opens as an ordinary chat, with its messages, on a station that does not have that group.
- On the phone, an answered question no longer appears again, and the chat list no longer shows a screen capture’s header.
- Transparent pictures, reading a picture and transcribing speech through OpenRouter now ask for models OpenRouter still offers. The earlier ones were withdrawn or end on December 28.
- When you write in the chat of a schedule that has already run, your message and an open approval stay on screen while the agent works.
- **E-STOP** also takes back messages from your chat apps that were waiting for an update, and stops one that has just arrived. The chat is told it will not run.
- **Reach** in Settings › Autonomy now says what each level does. Crew access decides what an agent can send.
- Spending limits identify which account is paying. Approval prompts give more context about where outside content came from. The key **This session** on an approval is now called **This task**, because it always ended with that task. **Deny** also stands on its notification.
- A file that disappears while a chat is being removed now gives a missing-file response. An empty file opens without requesting an invalid range.

### If you go back to 0.16.0

StarNet never offers 0.16.0 as an update. This only happens if you reinstall it yourself. Save a **Recovery bundle** in Settings › App & Backup first.

- The new displays you placed are removed. Your Gmail and chat triggers can be removed too.
- Folder and webhook triggers that use conditions lose them and are switched off.
- Workflows you made in the **Work** window do not show in 0.16.0, and their schedules run there with another workflow’s instructions. Turn those schedules off first. The workflows are there again after you update.
- A schedule you gave images with **Allow images** loses its extra access in 0.16.0 until you review it there.
- Do not count on updating again to bring the rest back.
