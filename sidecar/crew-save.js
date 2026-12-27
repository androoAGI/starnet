/* sidecar/crew-save.js — ONE AGENT'S ROW IN THE APP'S SAVE, changed by the station while no page is open.

   The app hydrates its crew from its save and pushes that crew back as the roster when it opens, so a change made to the
   roster alone came back undone: /yolo off as FULL ACCESS with no prompt (review 10-24), a /model from the terminal or a chat
   as the old model (0.17 review F5). The agent's row takes the same change, written the way the save-restore route writes a
   server-side change: on the save's own revision, a fresh updatedAt (the app adopts the newer copy at boot), never over a save
   this sidecar cannot read or one a newer StarNet wrote.

     const set = makeCrewSave({ store, degraded, seedMemos, now })
     set(agentId, { approvalMode } | { model, provider, … })     a null field is removed from the row
       -> { save:'patched'|'agrees' }      the save holds it
          { save:'no-record' }             the save has no row for this agent
          { save:'not-saved', why }        the save could not take it: the app may bring its own setting back when it opens */
'use strict';
const { note: failNote } = require('./failopen.js');

function makeCrewSave({ store, degraded, seedMemos, now }) {
  // an absent approval mode is "ask"; any other absent field is just absent
  const held = (row, key) => (key === 'approvalMode' ? (row[key] === 'full' ? 'full' : 'ask') : row[key] == null ? '' : row[key]);
  return function set(agentId, want) {
    const notSaved = why => ({ save: 'not-saved', why });
    if (degraded()) return notSaved('the station save was written by a newer StarNet');
    let state;
    try { state = store().loadState('agent'); } catch (e) { return notSaved('the station save could not be read (' + ((e && e.message) || e) + ')'); }
    if (state.status === 'unreadable') return notSaved('the station save is unreadable right now');
    // a torn save reads as no document, as a missing one does: neither holds the change, and the app seeds the station
    // from its own copy when it opens — never reported as if the roster were the whole station (review 10-24)
    if (state.status === 'corrupt') return notSaved('the station save is damaged');
    if (state.status === 'absent') return notSaved('the station has no app save yet');
    const doc = state.doc;
    if (!doc || typeof doc !== 'object') return notSaved('the station save holds no crew');
    const rows = [doc.agent].concat(Array.isArray(doc.agents) ? doc.agents : []).filter(x => x && typeof x === 'object' && String(x.id || '') === agentId);
    if (!rows.length) return { save: 'no-record' };
    const stale = rows.filter(x => Object.keys(want).some(k => held(x, k) !== held(want, k)));
    if (!stale.length) return { save: 'agrees' };
    for (const x of stale) for (const k of Object.keys(want)) { if (want[k] == null) delete x[k]; else x[k] = want[k]; }
    // the writer's name: 'approval-…' keeps the approval modes when an old window's copy is merged back (index.js
    // keepTerminalApprovals), so a later model change never takes that name off the save
    const at = now(), by = 'approvalMode' in want || /^approval-/.test(String(doc._saveClient || '')) ? 'approval-' : 'model-';
    Object.assign(doc, { updatedAt: Math.max(at, (Number(doc.updatedAt) || 0) + 1), _saveClient: by + at, _saveDirty: false });
    let result;
    try { result = store().save('agent', doc, { compareRevision: true }); } catch (e) { return notSaved('the station save refused the change (' + ((e && e.message) || e) + ')'); }
    if (!result || result.ok !== true) return notSaved(result && result.conflict ? 'the station save changed while it was written' : 'the station save refused the change');
    try { seedMemos(doc); } catch (e) { failNote('crew-save.seed-memos', e); }
    return { save: 'patched' };
  };
}
module.exports = { makeCrewSave };
