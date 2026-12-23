/* sidecar/access-words.js — an agent's stored instructions say the access it has NOW (0.17.0 release hold, "Setup and access").

   The page composes one approval line into every agent's instructions (frontend/app/app.js approvalClause) and rewrites it
   whenever the access changes. With no page open (the terminal's /yolo on a bare station) only the station's roster took the
   change: every routine, chat app and terminal turn after it still told the agent the old access until a page opened again —
   "ask first" to an agent on Full Access, and "you have the whole computer, do not pause" to one that had just lost it. The
   gate itself was always right; the words were not.

   restated(row) gives the row back with that one line rewritten in the page's own words. The sentence has one home: it is
   lifted from app.js as the terminal's composer lifts it (bin/lib/app-modules.js). Instructions without the line (written by
   hand, or from an old build) are left as they are. */
'use strict';
const fs = require('fs');
const path = require('path');
const { APPROVAL_LINE } = require('./granted-context.js');
const { note: failNote } = require('./failopen.js');

let clause = null;
function approvalClause(row) {
  if (!clause) {
    const { liftFunction, APP_DIR } = require('../bin/lib/app-modules.js');   // here, not at the top: a station without the terminal's files keeps the change and says so
    clause = new Function(liftFunction(fs.readFileSync(path.join(APP_DIR, 'app.js'), 'utf8'), 'approvalClause') + '\nreturn approvalClause;')();
  }
  return clause(row);
}

function restated(row) {
  const system = String((row && row.system) || '');
  if (!APPROVAL_LINE.test(system)) return row;
  try { const line = approvalClause(row); return Object.assign({}, row, { system: system.replace(APPROVAL_LINE, () => line) }); }
  catch (e) { failNote('access-words.restated', e); return row; }
}

module.exports = { restated };
