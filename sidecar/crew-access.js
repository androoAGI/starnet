'use strict';
// A Crew Access selection is one change to the existing crew, never a roster
// replacement. No model, instructions, new member or unattended grant can ride it.
const { createHash } = require('node:crypto');
const { cleanWords } = require('./deskproof.js');

const presets = new Map([
  ['careful', { approvalMode: 'ask', executionProfile: 'station-gear' }],
  ['balanced', { approvalMode: 'ask', executionProfile: 'trusted-project' }],
  ['open', { approvalMode: 'full', executionProfile: 'this-computer' }]
]);

const isolated = a => a.executionProfile === 'remote-ssh' || a.executionProfile === 'safe-cell';
function question(preset, roster, fits) {
  const full = preset === 'open', gear = preset === 'careful';
  const count = roster.size;
  const all = count === 1 ? 'the only crew member' : 'all ' + count + ' crew members';
  const names = new Map(), duplicates = new Set(), seen = new Set();
  for (const [id, a] of roster) {
    const name = cleanWords(a.name, 40).replace(/\s+/g, ' ') || id;
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
    names.set(id, name);
  }
  const list = [...names].map(([id, name]) => duplicates.has(name) ? name + ' (' + id + ')' : name);
  const moved = [...roster.values()].filter(isolated);
  const source = [...new Set(moved.map(a => a.executionProfile === 'remote-ssh' ? 'Remote SSH' : 'Safe Cell'))].join(' and ');
  const title = full ? 'StarNet — Full Access for your crew' : gear ? 'StarNet — change where agents run' : 'StarNet — approved project folders';
  const verb = full ? 'Give Full Access' : gear ? 'Use station gear' : 'Use project folders';
  const ask = full ? 'Give ' + all + ' FULL ACCESS on THIS COMPUTER?' :
    'Set ' + all + ' to ' + (gear ? 'STATION GEAR' : 'TRUSTED PROJECT') + ' and ask before risky steps?';
  const effect = full
    ? 'They can run commands, change files and use connected accounts without asking, including on existing unattended jobs.'
    : gear ? 'They use the station’s default environment, which may run commands locally.' : 'They can work in the project folders you approve.';
  const detail = effect + (source ? ' This replaces ' + source + ' for ' + moved.length + (moved.length === 1 ? ' agent.' : ' agents.') : '') +
    ' Autonomy and paused schedules stay as they are.';
  const summary = ask + '\n\n' + list.join(', ') + '\n\n' + detail;
  // For an unusually long roster, name the entire set by count. Never let
  // the desktop truncate a partial list or the description of the authority.
  return { title, verb, summary: fits(summary) ? summary : ask + '\n\n' + detail };
}

function applyCrewAccess(request, { roster, raw, pending, blocked, confirm, fits, save, json }) {
  const next = presets.get(request && request.preset);
  const members = request && request.members;
  if (!next || !Array.isArray(members) || !members.length) return json(400, { ok: false, error: 'Invalid crew access choice.' });
  if (blocked) return json(409, { ok: false, error: blocked });
  const seen = new Set();
  const stale = () => json(409, { ok: false, error: 'The crew changed. Review the current access before trying again.' });
  if (members.length !== roster.size) return stale();
  for (const m of members) {
    const a = m && roster.get(m.agentId);
    if (!a || seen.has(m.agentId) || m.name !== a.name || m.approvalMode !== a.approvalMode || m.executionProfile !== a.executionProfile) return stale();
    seen.add(m.agentId);
  }
  const changed = [...roster].filter(([, a]) => a.approvalMode !== next.approvalMode || a.executionProfile !== next.executionProfile);
  // Even an ask-first preset can move execution off SSH or out of a container.
  const raises = changed.some(([, a]) => isolated(a) || next.approvalMode === 'full' || (next.executionProfile === 'trusted-project' && a.executionProfile !== next.executionProfile));
  if (raises) {
    // The desk scope has a size cap. Bind the entire server-side roster (including
    // the agent identities and their current permissions) and both target axes.
    const scope = createHash('sha256').update(JSON.stringify([next, [...roster]])).digest('hex');
    if (!confirm(scope, question(request.preset, roster, fits))) return;
  }

  // Synchronous through the sealed durable write. Either every permission is
  // recorded or all in-memory rows and pending upgrade markers are restored.
  if (changed.length) {
    const markers = [...pending];
    for (const [id, a] of changed) roster.set(id, { ...a, ...next });
    pending.clear();
    let saved = false;
    try { saved = save(); }
    finally {
      if (!saved) {
        for (const [id, a] of changed) roster.set(id, a);
        for (const id of markers) pending.add(id);
      }
    }
    if (!saved) return json(500, { ok: false, error: 'Could not save crew access. Nothing changed.' });
    for (const [id] of changed) raw.set(id, { ...raw.get(id), ...next });
  }
  return json(200, { ok: true, crewAccess: [...roster].map(([agentId, a]) => ({ agentId, approvalMode: a.approvalMode, executionProfile: a.executionProfile })) });
}

module.exports = { applyCrewAccess };
