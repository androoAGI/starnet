'use strict';
// A Crew Access selection is one change to the existing crew, never a roster
// replacement. No model, instructions, new member or unattended grant can ride it.
const { createHash } = require('node:crypto');
const { cleanWords } = require('./deskproof.js');
const { reachesWholeHost } = require('./execution-profiles.js');

// A normally narrow profile can give a Full agent local files and screen
// control for the first time. Leaving Safe Cell can also unblock commands.
function localGain(previous, target, full) {
  if (!previous || !reachesWholeHost(target, full) || previous === target) return '';
  if (!reachesWholeHost(previous, full)) return target === 'safe-cell'
    ? 'Full Access to local files and screen control, commands blocked'
    : 'Full Access to local files, screen control and commands';
  return previous === 'safe-cell' && target !== 'safe-cell' ? 'Full Access can now run local commands' : '';
}

/* What a yes at the desk is bound to: the rows as they were asked about, without the earned track record. The page writes that
   line again whenever an agent finishes a run, and a yes given while someone was working used to be void for it. Everything
   that says who the agent is, what drives it or what it may do still voids the yes when it changes. */
function askedAbout(row) {
  if (!row) return row;
  const { track, ...bound } = row;
  return bound;
}

const presets = new Set(['careful', 'balanced', 'open']);

function describe(a, next) {
  if (next.approvalMode === 'ask') {
    if (a.executionProfile === 'remote-ssh') return 'Keep Remote SSH';
    if (a.executionProfile === 'safe-cell') return 'Keep Safe Cell';
    if (a.executionProfile === 'trusted-project') return 'Keep Trusted Project';
    return (a.executionProfile === 'station-gear' ? 'Station Gear' : 'This Computer') + ' → TRUSTED PROJECT';
  }
  switch (next.executionProfile) {
    case 'remote-ssh': return 'Remote SSH only · no local access';
    case 'safe-cell': return 'Safe Cell kept · commands blocked under Full Access, other local access applies';
    case 'station-gear': return 'Station Gear kept · full local access';
    case 'trusted-project': return 'Trusted Project kept · approved folders only';
    case 'this-computer': return (a.executionProfile === 'trusted-project' ? 'Trusted Project → ' : '') + 'THIS COMPUTER · whole local computer';
  }
}

function question(full, targets, next, fits) {
  const count = targets.size;
  const all = count === 1 ? 'this agent' : 'all ' + count + ' crew members';
  const names = new Map(), duplicates = new Set(), seen = new Set();
  for (const [id, a] of targets) {
    const name = cleanWords(a.name, 40).replace(/\s+/g, ' ') || id;
    if (seen.has(name)) duplicates.add(name);
    seen.add(name);
    names.set(id, name);
  }
  const groups = new Map();
  for (const [id, name] of names) {
    const label = describe(targets.get(id), next.get(id));
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label).push(duplicates.has(name) || count === 1 ? name + ' (' + id + ')' : name);
  }
  const title = full ? 'StarNet — Full Access' : 'StarNet — approved project folders';
  const verb = full ? 'Give Full Access' : 'Use project folders';
  const ask = full ? 'Give ' + all + ' FULL ACCESS?' : 'Use approved folders for local work and ask before risky steps?';
  const local = [...next.values()].some(r => !['remote-ssh','trusted-project'].includes(r.executionProfile));
  const effect = full
    ? 'Agents may edit files and use accounts without routine approval, even on existing unattended jobs. ' +
      (local ? 'Local reach can include project .env and .git, apps and screen control. ' : '') +
      'Credential protections and separate confirmations remain.'
    : 'Remote SSH and Safe Cell stay where they are.';
  const detail = effect + ' Autonomy and paused schedules unchanged.';
  const render = compact => ask + '\n\n' + [...groups].map(([label, agents]) =>
    label + ' — ' + (compact ? agents.length + (agents.length === 1 ? ' agent' : ' agents') : agents.join(', '))).join('\n') + '\n\n' + detail;
  const summary = render(false);
  // Compact large rosters by reach. Never truncate the actual authority.
  return { title, verb, summary: fits(summary) ? summary : render(true) };
}

function applyCrewAccess(request, { roster, raw, pending, blocked, confirm, fits, save, json, fullAccessReach }) {
  const { preset, members, agentId } = request || {};
  if (!presets.has(preset) || !Array.isArray(members) || !members.length) return json(400, { ok: false, error: 'Invalid crew access choice.' });
  if (blocked) return json(409, { ok: false, error: blocked });
  const stale = () => json(409, { ok: false, error: 'The crew changed. Review the current access before trying again.' });
  if (agentId !== undefined && (!roster.has(agentId) || members.length !== 1 || members[0]?.agentId !== agentId)) return stale();
  const targets = agentId === undefined ? roster : new Map([[agentId, roster.get(agentId)]]);
  if (members.length !== targets.size) return stale();
  const seen = new Set();
  for (const m of members) {
    const a = m && targets.get(m.agentId);
    if (!a || seen.has(m.agentId) || m.name !== a.name || m.approvalMode !== a.approvalMode || m.executionProfile !== a.executionProfile) return stale();
    seen.add(m.agentId);
  }
  // Turning Full Access off never changes a reach: it is saved at once and asks nothing. For a crew where everybody
  // asks, LET IT WORK moves local work to the project folders and names every move first; CHECK WITH ME takes it back
  // to what is placed on the station, which only narrows. Remote SSH and Safe Cell are nobody's preset and stay.
  const full = preset === 'open', asking = !members.some(m => m.approvalMode === 'full');
  const projects = preset === 'balanced' && asking, gear = preset === 'careful' && asking;
  const next = new Map();
  const changed = [...targets].filter(([id, a]) => {
    const executionProfile = full ? fullAccessReach(a)
      : projects && ['station-gear', 'this-computer'].includes(a.executionProfile) ? 'trusted-project'
      : gear && ['trusted-project', 'this-computer'].includes(a.executionProfile) ? 'station-gear' : a.executionProfile;
    const approvalMode = full ? 'full' : 'ask';
    next.set(id, {approvalMode, executionProfile});
    return approvalMode !== a.approvalMode || executionProfile !== a.executionProfile;
  });
  if (changed.length && (full || projects)) {
    const scope = createHash('sha256').update(JSON.stringify([agentId, preset, [...targets].map(([id, a]) => [id, askedAbout(a)]), [...next]])).digest('hex');
    if (!confirm(scope, question(full, targets, next, fits))) return;
  }

  // Synchronous through the sealed durable write. Either every permission is
  // recorded or all in-memory rows and pending upgrade markers are restored.
  if (changed.length) {
    const markers = [...pending];
    for (const [id, a] of changed) {
      roster.set(id, { ...a, ...next.get(id) });
      pending.delete(id);
    }
    let saved = false;
    try { saved = save(); }
    finally {
      if (!saved) {
        for (const [id, a] of changed) roster.set(id, a);
        for (const id of markers) pending.add(id);
      }
    }
    if (!saved) return json(500, { ok: false, error: 'Could not save crew access. Nothing changed.' });
    for (const [id] of changed) raw.set(id, { ...raw.get(id), ...next.get(id) });
  }
  return json(200, { ok: true, crewAccess: [...next].map(([agentId, a]) => ({ agentId, ...a })) });
}

module.exports = { applyCrewAccess, askedAbout, localGain };
