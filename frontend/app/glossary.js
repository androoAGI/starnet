/* STARNET — glossary.js : the one place the station explains its own words to a first-minute user.

   A pure term -> one-sentence map, consumed by hint.js (data-hint="<term>" tooltips). Copy law:
   lowercase station voice, eerie-not-cute, one plain sentence a beginner can act on. Every entry
   is grounded in how the term is ACTUALLY used in the code (marketplace.js / autonomy.js / stationui.js
   / returnstore.js) — not an aspirational definition. Keys are lowercased on lookup, so
   data-hint="REFIT" and data-hint="refit" resolve the same entry.

   UMD: a `Glossary` global in the browser; module.exports under node/tests. No DOM, no deps. */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else { root.Glossary = api; }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  // term -> one beginner-facing sentence. Keep each to a single sentence; no jargon inside the definition.
  const TERMS = {
    agent:        'one working AI identity with its own model, chat, workspace, memory, and run history.',
    crew:         'your station’s agents. Inspect one in AGENTS, add one in RECRUIT, edit your profile in YOU or see your next steps in QUESTS.',
    model:        'the AI engine an agent uses to think and answer; you can change it per agent.',
    effort:       'the reasoning depth used for a run — higher effort may think longer and cost more.',
    voice:        'the speaking style and personality an agent uses; it does not change its authority.',
    focus:        'the kind of work an agent is configured to prioritize, such as code, research, or operations.',
    provider:     'the service that supplies a model, such as OpenRouter, OpenAI, Anthropic, or a local server.',
    run:          'one bounded attempt to finish a message or task, with its own stop, cost, and result.',
    approval:     'your explicit yes or no before a watched agent performs a sensitive action.',
    transcript:   'the durable conversation record for one chat thread, including what happened after restarts.',
    deliverable:  'a finished file or result you can inspect in WORK › RESULTS › FILES & REVIEWS.',
    artifact:     'a file produced or checked by a run, recorded with its path and verification evidence.',
    verification: 'a fresh check performed after the work changed, so completion is proved instead of claimed.',
    context:      'the conversation and evidence currently visible to the model; older material can be compacted safely.',
    fallback:     'the next configured model or credential tried when the current provider cannot continue.',
    settings:     'the station controls for providers, models, voice, budget, permissions, and saved data.',
    update:       'a new StarNet build; the UPDATES panel shows the version and its verified delivery state.',
    restore:      'return an agent’s workspace files to a saved restore point without rewriting unrelated station data.',
    logbook:      'this agent’s durable run history — what ran, how it ended, and what it cost.',
    notification: 'an agent waiting on you, work that finished while you were elsewhere, or something that stopped — click one to go there.',
    manual:       'the reopenable guide to first steps, the real work loop, gear, wiring, and growth.',
    commander:    'you — the person who directs the station, grants authority, and judges its work.',
    work:         'the workflows and results for this room. Start a workflow, plan a task or check your automations.',
    build:        'opens BUILD MODE to lay out rooms, place equipment and connect conveyor lines.',
    system:       'opens SETTINGS, UPDATES and the FIELD MANUAL. Agent history and restore points live in each agent’s Record tab.',
    workstream:   'the saved conversation behind a COMMS session (one row under its agent in CREW); planned task conversations also appear as cards on WORK › TASKS.',
    orchestrator: 'the lead agent you talk to first — new agents inherit its model unless you pick another.',
    overseer:     'your first agent; it leads and delegates — and holds the shared gear any specialist can draw on.',
    refit:        'the station’s build mode — open it from the dock to place desks, furniture, gear, and workflow lines.',
    // the conveyor builder's own word (2026-09-27 audit F1): what a WORKFLOW is, in the order work meets it
    workflow:     'a list of steps. Choose an agent and task for each one. A conveyor carries work from the INBOX through each WORKSTATION to the OUTBOX.',
    clearance:    'how hard the agent’s model thinks — more diamonds mean deeper (slower) reasoning.',
    lane:         'the kind of work a class is built for: CODE, RESEARCH, or general OPS.',
    dish:         'the WEB gear — with it on station, an agent can search and fetch live pages.',
    cabinet:      'the FILES gear — with it on station, an agent can read, write, and search your workspace.',
    notebook:     'the MEMORY gear — a durable notebook the agent can save to and recall later.',
    workbench:    'the TERMINAL gear — lets an agent run and test real code (each run asks you first).',
    studio:       'the IMAGES gear — lets an agent generate and read visuals.',
    seed:         'a saved idea you can hand back to an agent later so it picks up right where you left off.',
    drafted:      'written up by the station for you to review — nothing is summoned until you confirm it.',
    sidecar:      'the small local program that actually runs your agents — the app talks to it in the background.',
    // the WORK vocabulary, each on ONE axis (UX confusion audit 2026-07-15: recipe=WHAT to run,
    // routine=WHEN it runs, task=WHERE live work sits, quest=progress/suggestions — never a place work lives).
    automation:   'open WORK › AUTOMATIONS to check schedules, review work or pause a goal.',
    mywork:       'open WORK for this room’s workflows, tasks and results.',
    automate:     'choose Repeat in a workflow to set a schedule or give one agent a goal.',
    connect:      'opens ABILITIES › SERVICES for the services agents use. Choose CHANNELS to chat from Telegram, Slack or Discord.',
    routine:      'a ready-made or typed job put on a schedule (every morning, hourly) — WHEN work runs; manage them under WORK › AUTOMATIONS › SCHEDULES.',
    loop:         'one agent keeps working toward a goal. Use WORK › AUTOMATIONS › UNTIL COMPLETE to check progress, review the work or pause it.',
    recipe:       'a ready-made job an agent can run right now — WHAT to run; launching one lands it on WORK › TASKS.',
    task:         'a planned piece of work created on the board or started from the TASK LIBRARY or a goal — it appears on WORK › TASKS and opens as a COMMS session.',
    quest:        'a suggestion or progress marker from the station — accepting one starts real work; it is never a second to-do list.',
    skill:        'something an agent CAN do — some skills only switch on once their gear is on station. Browse them under CONNECT › ABILITIES ▸ SKILLS.',
    toolset:      'a family of tools you can switch on or off for agents (web, files, terminal…) — the switches live in CONNECT › ABILITIES › TOOLS.',
    capability:   'the same tool families as TOOLS, read-only — what an agent is equipped with right now; see them under CONNECT › ABILITIES.',
    connector:    'an outside service you plug IN so agents can use it as a tool (calendar, Slack actions, databases).',
    app:          'something your crew built for you in its own window — a dashboard, a tracker, a tool, a game. Describe it (or a change) in plain words; it can refresh itself on a schedule.',
    apps:         'where you describe your first app, open an existing one or choose + NEW APP.',
    channel:      'your way IN from a messaging app — connect Telegram/Slack/Discord and talk to your agents from your pocket.',
    autonomy:     'how far an agent may act on its own between your messages — you set the ceiling.',
    initiative:   'whether an agent starts work on its own — WAIT, SUGGEST, SMALL JOBS or FREE, set in SETTINGS › AUTONOMY.',
    reach:        'what an away job leaves for you: OBSERVE (a written draft, no tools), LOCAL ONLY (uses tools, leaves files), SEND & PUBLISH (the same for now). It gives no new permission; CREW ACCESS decides what an agent can send.',
    pace:         'how many small unattended jobs an agent may do per day at most.',
    xp:           'experience an agent earns from work you rate well — it levels up as it proves itself.',
    workspace:    'the folder on your machine where an agent’s files land (workspaces/<agent>/).',
    desk:         'an agent’s own workstation — it needs one placed in BUILD MODE before it can take floor work.',
    recruit:      'recruit a new agent from a class onto your crew, or re-spec the agent you already have.',
    slag:         'a post-mortem of a run that ended without producing anything — its cause, and the fix.',
    kudos:        'the good ratings you give an agent’s work — they raise its satisfaction and earn it XP.',
    leash:        'the cap on how many jobs an agent may do on its own before it stops and waits for you.',
    beat:         'one small unattended job the station does while you’re away — the daily limit caps how many.',
    'restore point': 'a saved snapshot of an agent’s workspace you can roll it back to.',
    uplink:       'the live link to your station — full bars while it answers, red when it stops.'
  };

  // lookup: case-insensitive, trims surrounding whitespace. Returns the sentence or null (caller shows nothing).
  function lookup(term) {
    if (term == null) return null;
    const key = String(term).trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(TERMS, key) ? TERMS[key] : null;
  }

  function has(term) { return lookup(term) != null; }

  return { TERMS, lookup, has };
});
