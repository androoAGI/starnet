/* sidecar/capability/solo-routine.js — A ROUTINE RUNS ONE AGENT ALONE: the one wording of that fact.

   THE REPORT (community, 2026-11-30). A Commander built a clipping workflow on the floor and it worked when they ran
   it by hand. They then asked for it on a schedule from COMMS. The lead made routines with routine.create whose
   prompts said "start the workflow" and "hand this to the editor". Every fire came back green and no clip was ever
   published. Their agent's own diagnosis: the scheduled run "couldn't access the workflow-start or delegation tools".

   BOTH HALVES ARE BY DESIGN AND STAY:
     - A scheduled run is never a lead (cron-driver.js passes no `lead`, so capability/office.js adds no orchestrator
       object): it holds no team.dispatch, team.spawn, station.test_line or station.start_line. Run Now is the same run.
     - A routine saved without `runsLine` never walks its line (cron-store `runsLine`, Andrew's ruling 2026-08-07): it
       buys exactly one run. Only the line's own Workflow panel (ADD A SCHEDULE) and station.start_line save one that
       runs the whole line.
   What was wrong is what the two models were TOLD:
     - the lead: routine.create was "whenever the Commander wants anything recurring, scheduled or automated", and
       nothing said a routine is one agent's own run or that a line has its own start;
     - the scheduled run: its ground-truth note named missing web, files and terminal, never delegation or lines, and
       tool.search answered a search for either with "No hidden tool matched".

   This module is the one wording, used by the capability note (capsummary.js), tool.search (toolsearch.js soloNote)
   and routine.create's own answer (tools/builtin/routines.js), so all three say the same true thing: what a routine
   cannot do, why, and the step that works.

   Pure: no I/O, no policy. It only explains decisions office.js and cron-store already made. */
'use strict';

// what a routine's prompt most often reaches for and a scheduled run never holds (the lead's kit, capability/registry.js)
const LEAD_ONLY = ['station.start_line', 'station.test_line', 'team.dispatch', 'team.spawn'];

/* isSoloRoutineRun(o) — the host's predicate, over host-minted run facts only (never prompt text):
     routine    surface 'autonomous' + a routine trigger + a cronJobId (the same test capCtx.cronJobId is minted from)
     runsLine   the routine belongs to a line: its result is handed to the next step, so it is not "alone"
     lineHop    a later step of a line
     delegatedBy a worker (never a routine's own run)
     tools      the run's resolved tool names: a run that really holds team.dispatch is told nothing here */
function isSoloRoutineRun(o) {
  o = o || {};
  if (o.routine !== true || o.runsLine === true || o.lineHop === true || String(o.delegatedBy || '').trim()) return false;
  const tools = Array.isArray(o.tools) ? o.tools : [];
  return !LEAD_ONLY.some(n => tools.indexOf(n) >= 0);
}

const FIX = 'the Commander puts the line itself on a schedule (the line\'s Workflow panel, ADD A SCHEDULE) or asks for it in COMMS';

// tool.search: { names, why, enable } — the shape toolsearch.js prints for a withheld tool
function gap() {
  return {
    names: LEAD_ONLY.slice(),
    why: 'a routine runs one agent alone: handing work to other agents and starting a workflow line belong to a conversation '
      + 'the Commander starts, never to a scheduled run',
    enable: 'do the part of this job you can do yourself, then say in your closing clause that the rest needs the whole line: ' + FIX
  };
}

// the capability note's line (capsummary.js), inside <capabilities_ground_truth>
function note() {
  return '- This routine runs you ALONE: you cannot hand work to other agents or start a workflow line on this run. '
    + 'If the job needs that, do what you can yourself and say so in your closing clause: ' + FIX + '.\n';
}

/* routine.create's answer on a station that HAS workflow lines (`lines` = their names, read by the host off the compiled
   plan's own line records). The routine is saved as asked: the lead cannot know which the Commander meant until it is
   told the difference, so this says it once, at the call, where it costs nothing on any other turn. No lines: '' (no
   hint). A name is the Commander's own label for a line on their floor: shown as plain words (letters, digits, space,
   - _ . only, 40 chars, at most 4 of them), never as markup, so a label cannot pose as an instruction. */
const MAX_NAMED = 4;
function plainName(v) {
  return String(v == null ? '' : v).replace(/[^A-Za-z0-9 _.-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
}
function createHint(agentName, lines) {
  const list = Array.isArray(lines) ? lines : [];
  const n = list.length;
  if (!n) return '';
  const who = plainName(agentName) || 'its agent';
  const named = list.map(plainName).filter(Boolean);
  const shown = named.slice(0, MAX_NAMED).join(', ') + (named.length > MAX_NAMED ? ', and ' + (named.length - MAX_NAMED) + ' more' : '');
  return 'This routine runs ' + who + ' alone, as one run: it cannot hand work to other agents or start a workflow line. '
    + 'This station has ' + n + ' workflow line' + (n === 1 ? '' : 's') + (shown ? ' (' + shown + ')' : '') + '. '
    + 'If the Commander meant a line to run on this schedule, remove this routine (routine.manage) and set the line\'s own '
    + 'start instead: station.start_line { line, schedule, job } (tool_search "station builder").';
}

module.exports = { LEAD_ONLY, isSoloRoutineRun, gap, note, createHint };
