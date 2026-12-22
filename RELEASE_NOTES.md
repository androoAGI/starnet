# StarNet v0.17.0

StarNet 0.17.0 brings a new first meeting with your Overseer, redesigned station controls and a dated timeline in Comms. You can give your crew a job in one Inbox, coach a step from its output and test the revision before saving it. Returning users can pick up their existing station without repeating completed setup.

### Before you update

- **From 0.16.0:** let your agents finish before you press **Install update**. In 0.16.0, **Wait for agents** only closes the message. It does not wait. If the final save fails, the station stays open so you can retry. Keep that window open until your changes are saved.
- **If you install by hand instead:** quitting 0.16.0 stops your schedules and goals, and they stay stopped after the update. Press **Resume automation** at the top of 0.17.0 to start them again. From 0.17.0 on, quitting no longer stops them.
- **Your next update:** in 0.17.0, **Wait for agents** lets active runs finish, holds back new ones, saves a recovery point and then installs. Update Center names any files the recovery point had to leave out.
- **Going back to 0.16.0 deletes part of your setup, for good.** It removes Gmail and chat triggers, and the new displays you placed. Folder and webhook triggers stay on without their conditions, so every file or call starts the workflow. Updating again does not bring any of this back. Save a **Recovery bundle** in Settings › App & Backup first. StarNet never offers 0.16.0 as an update, so this only happens if you reinstall it yourself.
- **Enhanced** is the default screen style. You can switch to **Classic** if you prefer the earlier look. Smaller screens give more space to the conversation.
- A workflow test can use your selected provider and its usual allowance. Review the model, tools and destination before you test or schedule a change. A model change can require fresh permission to run unattended.
- **Crew Access** asks once for the listed changes. It leaves Autonomy and paused schedules alone. **Full Access** also covers the jobs your agents already run on their own. If a change cannot be verified, use **Check again** to read back the current settings.

### Your first session

- On a new station, **Hold to Awaken** introduces your Overseer. Choose quick setup or talk through what you want to accomplish. If you are unsure, you can try a first task without making it your standing goal.
- On an existing station, a crew conversation reopens with its own agent and model. Your profile and dock progress stay with the Overseer. If you closed the app during setup, the interview resumes with the Overseer and your crew chats stay available.

### Find a conversation

- Search Crew for an agent, chat title or words in a conversation. Select a result with the mouse or keyboard. A match from delegated work opens in the conversation that requested it.
- If some saved history is still loading, search says so. Results update as those chats arrive. The selected agent and room limit which conversations appear.
- Comms groups consecutive reports from your time away by date. Long previews end at a sentence or word. Expand an action to see what happened, or return to a conversation to finish a saved draft.
- Tap the open Work, Crew, Connect or Apps button again to collapse it. Reopen it to return to your draft. Long notifications and tool records on an agent’s desk put the details behind a short summary.
- Voice input handles a quick release or a cancelled hold while the microphone is getting ready. Cancelling a take preserves what you typed. Voice features depend on microphone permission and your configured speech service.

### Talk to your crew

- In a group, **Lead** keeps one agent in charge of replies. Choose **Discussion** to hear everyone in order, or **Independent** to get separate answers followed by a comparison from the lead. These modes use one turn per member, plus a turn for the comparison in Independent mode. Type **@name** to ask just one member.
- Choose **Make lead** in the agent list. Follow each agent’s progress, jump to new replies and retry a failed answer even when someone else finishes later.
- Group chats can use their approved project folder. Each agent keeps its own permissions. Share files up to 8 MiB each, including screenshots for models that support images.

### Build and run work

- Place computers and displays in rooms, assign an agent to a Duty Console and follow a job across its workflow steps. Existing conveyor workstations and saved schedules carry forward.
- In Work or Build Mode, put this week’s material in **Inbox** and keep each agent’s recurring job in **Instructions**. Review the destination before a manual run. You can require Inbox text so the workflow waits for you to supply it.
- Open **Output** to see a step’s reply and recorded files. **View received data** shows the handoff. **Outbox** shows the final delivery. Opening the last step from there keeps that delivery selected, even if you have since tried a test.
- **Test to here** lets you review the steps before you choose **Run with tools**. The team works from the Inbox through that step and stops before Outbox delivery. Live tools can still change files or send messages. Choose **Text only** for a preview without tools.
- Workflows can search and read public pages without a Web dish. That research uses a temporary, signed-out browser when the agent lacks an existing browser grant. Saved sign-ins, connected accounts and actions such as sending messages still require their own access. This covers workflows you run yourself or on a schedule. One started by a file, a webhook, Gmail or a chat message still needs a Web dish or other web access. Disabled tools, approval prompts and schedule limits still apply.
- Build Mode loads the visible part of the furniture list as you scroll. The Inbox and Outbox artwork and the Instructions typeface now use the same assets in Work and Build Mode.
- On supported models, choose **Improve** to tell the agent what went wrong. Draft new instructions, use **Test cold** to try them without the coaching conversation, then compare and save. These previews use text and model quota. They cannot open files, run tools or deliver results. Use **Run** to check actual files or work with Antigravity.
- Build Mode’s **Watch it** previews the selected line without running agents. **Step through** uses real agents and pauses at handoffs. A real job can use tools and deliver work.
- Start a workflow on a schedule or from a configured event. Work distinguishes a result that has been delivered from one that still needs your review.
- When spending records are incomplete, affected unattended runs wait for reconciliation. A refused interval stays on its original schedule instead of drifting with each delay.

### Around the station

- Settings, Agent Access, Tools, Skills, Channels, Schedules and the Trophy Case have redesigned controls. Review agent access and model choices before restarting unattended work.
- Rooms have updated lighting, exterior walls and screen reflections. The station metal follows your theme. Displays can mount on the wall or stand on a pedestal.
- OpenRouter model choices use provider model names. Custom connections check the endpoint and key together. You can choose Antigravity as your Overseer during setup, in Settings or in COMMS. Sign in through the local Antigravity CLI and choose a model from your plan. Your Overseer can hand work to crew members on other providers. Their usual access and costs apply. Background planning needs a separate model.
- Crew search, Build Mode and the Apps window fit smaller displays and larger text. If a provider sends back a broken reply, StarNet asks once more, then tries your fallback model or shows the failure. In Schedules, you can see when a model change has paused unattended access and review the grant.
- Spending limits identify which account is paying. Approval prompts give more context about where outside content came from.
- A file that disappears while a chat is being removed now gives a missing-file response. An empty file opens without requesting an invalid range.
