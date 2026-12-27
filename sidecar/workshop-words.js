'use strict';
/* workshop-words — what an away build's card is told about itself, from recorded data only (moved out of index.js
   2026-12-09 so it stays within the file-size ratchet).

   workshopBecause(item) -> the card's "Picked from" line: the grounding-checked GROUNDS quote or the queued ask; ''
                            when it adds nothing over the title.
   workshopGoalOf(focus) -> { kind, label } for the night focus a build was chosen for (the resolver's pick over the
                            Commander's own goal, quests, north star, projects, threads and repeated work), or null.
   workshopGoal(item)    -> the goal a queued item carries, or null (a build queued by hand has none: its ask is the why).
   WORKSHOP_READY_FIELD  -> the deliverable.json line every build prompt uses to ask for the card's ONE plain lead line. */

function workshopBecause(item) {
  const it = item || {};
  const grounds = String(it.grounds || '').replace(/\s+/g, ' ').trim();
  const detail = String(it.detail || '').replace(/\s+/g, ' ').trim();
  const title = String(it.title || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const pick = grounds || detail;
  if (!pick || pick.toLowerCase() === title) return '';   // adds nothing over the headline → omit
  return pick.length > 300 ? pick.slice(0, 300) + '…' : pick;
}
function workshopGoalOf(focus) {
  const f = focus || null;
  const label = f ? String(f.label || '').replace(/\s+/g, ' ').trim() : '';
  if (!label) return null;
  return { kind: String(f.kind || ''), label: label.slice(0, 160) };
}
function workshopGoal(item) {
  const g = item && item.goal;
  return (g && String(g.label || '').trim()) ? { kind: String(g.kind || ''), label: String(g.label) } : null;
}
const WORKSHOP_READY_FIELD = '    "ready": "<ONE plain line, under 16 words, the Commander reads first: what is ready and the one thing they do next, in their terms (e.g. \\"A faster movement patch for your parkour game. Apply it, then play one run.\\"). No jargon, no file names>",\n';

module.exports = { workshopBecause, workshopGoalOf, workshopGoal, WORKSHOP_READY_FIELD };
