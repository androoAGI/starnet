/* sidecar/run-name.js — the name a run wears when the station started it by itself. Such a run is asked with an internal prompt
   that opens with a marker ("[NIGHTSHIFT_ACT] INTERNAL — …"); RECORD, USAGE and the activity list showed those words as the
   run's name. runName(text) -> the job's own title when the prompt still carries it, else what kind of work it was. Any other
   text comes back untouched. Rows an older build saved hold only the first 120 characters, so they get the kind. */
'use strict';
const KINDS = {
  NIGHTSHIFT_ACT: { job: /(?:^|\n)- JOB: ([^\n]+)/, name: 'Work it picked while you were away' },
  WORKSHOP_SHIFT: { job: /(?:^|\n)BUILD THIS:\n([^\n]+)/, name: 'A build from your away list' },
  IMPLEMENT_BUILD: { job: /(?:^|\n)THE PLAN YOU WROTE: "([^"\n]+)"/, name: 'Building a plan you approved' }
};
function runName(text) {
  const s = String(text == null ? '' : text);
  const m = /^\s*\[(NIGHTSHIFT_ACT|WORKSHOP_SHIFT|IMPLEMENT_BUILD)\]/.exec(s);
  if (!m) return s;
  const job = KINDS[m[1]].job.exec(s);
  return (job && job[1].trim()) || KINDS[m[1]].name;
}
module.exports = { runName };
