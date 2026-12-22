/* sidecar/agy/steps.js — WHAT AN OUTSIDE AGENT ALREADY DID, from what the station wrote down (fix-antigravity 2026-12-21).

   An outside agent (a provider whose registry profile is `externalHarness`: Antigravity) acts with its OWN tools. StarNet cannot
   replay, undo or disprove what one did. So, for every way a run starts (chat, workflow step, schedule, delegated worker):
     1. a run on one that was cut off is CLOSED. The station never starts it again by itself (run-journal.js status 'closed',
        run-recovery.js refuses to plan it); the person decides.
     2. whoever reads about the cut, or about a failure, reads what the agent had reported doing, so a second go is a choice.
        The list is what the station recorded as the agent reported it (run-journal.js 'outside_step' records).
   The words claim what the station holds and no more: "no record of it running anything" never becomes "nothing happened".

   Pure: no clock, no io.
     isOutside(provider) -> bool                nameOf(provider) -> 'Antigravity'
     stepOf(ev) -> { callId, name, label, looks }       one reported tool call (acp-client.js mapUpdate 'tool_start')
     makeSteps(onStep) -> { started(ev), asked(ev), answered(callId, yes), ended(callId, isError), list() }   one run's own record:
                                                each change goes to onStep (the run host journals it), list() is what it holds now
     fold(records) -> steps                     the newest word on each call, in the order the agent reported them
     did(steps, max?) -> text                   what it had done and what a second go may repeat
     failed(words, steps, max?) -> text         a failure's real reason, then did(). steps null = the agent was never handed the message
     interrupted(provider, steps, max?) -> text the station stopped mid-run: that, then after()
     after(provider, steps, max?) -> text       that it was not started again, then did(), for a sentence that already said the station
                                                stopped (a workflow job's). steps null = what it did may not be told, its session was
                                                deleted: only the first part
   A step's `state` is 'started' | 'done' | 'failed', or 'asked' (it waits for a yes) and 'refused' (it was answered no): those two never ran. */
'use strict';
const { getProviderProfile } = require('../providers/registry.js');

const LABEL_MAX = 160, LISTED_MAX = 8, STEPS_MAX = 400, TEXT_MAX = 1200;
const STATES = new Set(['started', 'done', 'failed', 'asked', 'refused']);
const ENDED = new Set(['done', 'failed', 'refused']);
const LOOKS = /^agy_(?:read|search|think)$/;             // looking changes nothing: a second go repeats no effect
const LOOKING_LINK = /^(?:crew_list|memory_search)$/;    // the crew link's own two reads (crew-mcp.js), which agy reports as 'execute'

const str = v => (v == null ? '' : String(v));
const flat = v => str(v).replace(/\s+/g, ' ').trim();
const cut = (s, n) => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);

function isOutside(provider) {
  const id = str(provider).trim();
  return !!(id && (getProviderProfile(id) || {}).externalHarness);
}
function nameOf(provider) { return str((getProviderProfile(str(provider)) || {}).name) || 'the outside agent'; }

// what one reported call is called in a sentence: the command itself when the agent gave one, else its own title and file
function stepOf(ev) {
  const e = ev || {}, input = e.input && typeof e.input === 'object' && !Array.isArray(e.input) ? e.input : {};
  const link = input.ServerName === 'starnet-crew' ? str(input.ToolName) : '';
  const title = flat(e.title), command = flat([input.CommandLine, input.commandLine, input.command, input.cmd].find(c => typeof c === 'string' && c.trim()));
  const where = flat((Array.isArray(e.locations) ? e.locations : [])[0]);
  let label = command && !title.includes(command) ? command : title;
  if (label === title && where && !title.includes(where)) label = (label ? label + ' · ' : '') + where;
  return { callId: str(e.callId).slice(0, 200), name: str(e.name).slice(0, 64), label: cut(label || str(e.name) || 'a step', LABEL_MAX),
    looks: LOOKS.test(str(e.name)) || LOOKING_LINK.test(link) };
}

function fold(records) {
  const steps = [], newest = new Map();   // callId -> its step; an id used again after its call ended is another call
  for (const r of Array.isArray(records) ? records : []) {
    const id = str(r && r.callId);
    if (!id || !STATES.has(r.state)) continue;
    let s = newest.get(id);
    if (!s || (ENDED.has(s.state) && !ENDED.has(r.state))) {
      if (steps.length >= STEPS_MAX) continue;
      newest.set(id, s = { callId: id, name: '', label: '', looks: false });
      steps.push(s);
    }
    if (r.name) s.name = str(r.name);
    if (r.label) s.label = cut(flat(r.label), LABEL_MAX);
    if (typeof r.looks === 'boolean') s.looks = r.looks;
    s.state = r.state;
  }
  for (const s of steps) if (!s.label) s.label = s.name || 'a step';
  return steps;
}

function makeSteps(onStep) {
  const records = [], known = new Map(), refused = new Set();
  const tell = record => { records.push(record); if (typeof onStep === 'function') onStep(record); };
  // agy names a call when it reports it and may add the command when it asks: the step is all it has said so far
  const about = ev => {
    const all = Object.assign({}, known.get(ev.callId));
    for (const [k, v] of Object.entries(ev)) if (v != null && v !== '' && !(Array.isArray(v) && !v.length)) all[k] = v;
    known.set(ev.callId, all);
    return stepOf(all);
  };
  return {
    started: ev => tell(Object.assign(about(ev), { state: 'started' })),
    asked: ev => tell(Object.assign(about(ev), { state: 'asked' })),
    answered: (callId, yes) => { if (yes) refused.delete(callId); else refused.add(callId); tell({ callId, state: yes ? 'started' : 'refused' }); },
    ended: (callId, isError) => { if (known.has(callId)) tell({ callId, state: refused.has(callId) ? 'refused' : isError ? 'failed' : 'done' }); },
    list: () => fold(records)
  };
}

const HOW = { started: ' (started, not finished)', failed: ' (it failed)', done: '' };
function listed(acted, count) {
  const items = new Map();   // the same step twice reads once, with its count
  for (const s of acted) { const text = s.label + HOW[s.state]; items.set(text, (items.get(text) || 0) + 1); }
  const all = Array.from(items, ([text, n]) => (n > 1 ? text + ' (' + n + ' times)' : text));
  const shown = all.slice(0, count), left = all.length - shown.length;
  if (!shown.length) return left + (left === 1 ? ' step' : ' steps');   // no room to name one: how many, never a bare "3 more"
  return shown.join('; ') + (left ? '; and ' + left + ' more' : '');
}
// lead + what it (who) had done, inside max characters: fewer steps are named before a word is cut
function said(lead, steps, max, who) {
  const reported = (Array.isArray(steps) ? steps : []).filter(s => s && s.state !== 'refused' && s.state !== 'asked');
  const acted = reported.filter(s => !s.looks), room = max || TEXT_MAX, it = who ? who[0].toUpperCase() + who.slice(1) : 'It';
  if (!acted.length) return cut(lead + (reported.length ? it + ' had only looked things up.' : 'StarNet has no record of it running anything.'), room);
  let text = '';
  for (let n = Math.min(LISTED_MAX, acted.length); n >= 0; n--) {
    text = lead + it + ' had already done: ' + listed(acted, n) + '. Trying again may repeat that.';
    if (text.length <= room) return text;
  }
  return cut(text, room);
}
function did(steps, max) { return said('', steps, max); }
function failed(words, steps, max) {
  const why = flat(words), lead = why ? why + (/[.!?]$/.test(why) ? ' ' : '. ') : '';
  return steps ? said(lead, steps, max) : lead + 'It had not started on this, so nothing ran.';
}
const NOT_AGAIN = 'It was not started again.';
// an interrupted run whose agent has been moved to an outside agent since: carrying it on would hand that agent the whole job from the start
const NO_CONTINUE = 'This was cut off before it finished, and Antigravity cannot pick it up from where it stopped. Send it again if you still want it.';
function after(provider, steps, max) { return steps ? said(NOT_AGAIN + ' ', steps, max, nameOf(provider)) : NOT_AGAIN; }
function interrupted(provider, steps, max) {
  const lead = 'Interrupted: StarNet stopped while ' + nameOf(provider) + ' was working on this. ';
  return lead + after(provider, steps, (max || TEXT_MAX) - lead.length);
}

module.exports = { isOutside, nameOf, stepOf, makeSteps, fold, did, failed, after, interrupted, NO_CONTINUE };
