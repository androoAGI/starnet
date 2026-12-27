/* Read-only explanations of the existing equipment model. Never grants access. */
'use strict';
(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.EquipmentHelp = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const PURPOSE = {
    computer: 'A desk gives an agent a place to work.',
    cabinet: 'Read, create and search files.', dish: 'Search the web and use a browser.',
    workbench: 'Run commands, build software and check the results.',
    notebook: 'Keep notes and remember useful information.',
    studio: 'Create and inspect images.', jukebox: 'Use your connected Spotify account.',
    orchestrator: 'Let the lead delegate work to other agents.',
    connector: 'Use tools from a connected service.'
  };
  const ABILITY_NAMES = { cabinet: 'FILE ACCESS', dish: 'WEB & BROWSER', workbench: 'TERMINAL', notebook: 'MEMORY', studio: 'IMAGES', connector: 'CONNECTED SERVICES', jukebox: 'SPOTIFY' };
  // A capability mapping takes precedence over a prop's visual category or old catalog tier.
  // Some furniture grants tools; some impressive-looking machinery is only decoration.
  function kind(spec, cap) {
    if (cap && cap !== 'computer') return 'abilities';
    if (cap === 'computer' || spec.tier === 'functional') return 'equipment';
    return 'decoration';
  }
  function label(spec, cap) {
    if (cap === 'computer') return 'WORKSTATION';
    if (cap) return 'ABILITY · ' + (ABILITY_NAMES[cap] || cap.toUpperCase());
    if (spec.cat === 'workflow' && spec.tier === 'functional') return 'WORKFLOW EQUIPMENT';
    if (spec.tier === 'functional') return 'STATION EQUIPMENT';
    return 'DECORATION · APPEARANCE ONLY';
  }
  // This is TOOL ACCESS, not proof that an external account/provider is connected.
  function access(cap, view) {
    if (!view || !view.authority || !Array.isArray(view.toolsets)) return { state: 'unknown', label: 'CHECK ACCESS' };
    const row = view.toolsets.find(t => t.object === cap);
    if (!row) return { state: 'service', label: 'CHECK SERVICE' };
    if (row.available) return { state: 'available', label: 'AVAILABLE', source: row.grantSource };
    if (!row.enabled) return { state: 'off', label: 'SWITCHED OFF' };
    return { state: 'missing', label: 'ADD EQUIPMENT' };
  }
  // The name the floor shows for a room: joined rooms share one (RoomScope), and a section's own name is on no sign.
  const named = (station, id) => typeof RoomScope !== 'undefined' && RoomScope.nameRecord ? RoomScope.nameRecord(station, id) : station.roomById(id);
  function inspect(station, agentId, propType) {
    const cap = station.capForProp(propType);
    const roomId = station.agentRoomId(agentId);
    const props = station.props();
    const room = roomId && named(station, roomId);
    const within = p => !roomId || station.roomAt(p.x, p.y) === roomId || !!station.equipmentSharedFrom?.(agentId,p.id);
    const equivalents = cap ? props.filter(p => within(p) && station.capForProp(p.t) === cap) : [];
    const objects = roomId ? station.bayObjects(agentId) : props.map(p => ({ objectType: station.capForProp(p.t) }));
    const placed = [...new Set(objects.map(o => typeof o === 'string' ? o : o.objectType).filter(Boolean))];
    return { cap, placed, roomId, scope: roomId ? (room && (room.name || room.label) || 'the agent’s desk room') : 'the station',
      purpose: PURPOSE[cap] || '', count: equivalents.length,
      duplicates: cap === 'computer' ? 'Each workflow agent needs its own assigned desk.'
        : cap === 'connector' ? 'Each portal can represent a different connected service.'
        : cap ? 'One of each ability is enough in this scope. Matching badges provide the same ability; extra copies do not add more tools.'
        : 'Decoration changes the look of your station, not its tools.' };
  }
  function status(facts, view) {
    if (!facts.cap) return facts.duplicates;
    if (facts.cap === 'computer') return facts.duplicates;
    if (!view || !view.authority || !Array.isArray(view.toolsets)) return 'Current access could not be checked. Open Abilities to inspect it.';
    const row = view.toolsets.find(t => t.object === facts.cap);
    if (!row) return 'See Abilities for this service’s connection and access.';
    if (row.available) return 'Already available to ' + view.authority.name + ' · ' + row.grantSource + '. No extra prop needed.';
    if (!row.enabled) return 'This toolset is switched off. Open Abilities to enable it; placing another prop will not enable the switch.';
    return 'To add this ability, place one matching prop in ' + facts.scope + '. Actions still follow this agent’s access settings.';
  }
  /* WHAT STARTED A WORKFLOW DECIDES THE WEB (0.17 review D8). Run and a schedule give every step public web research. A start from
     outside (a file, a webhook, Gmail, a chat message, another workflow's SEND TO) gives a step only what its room holds (sidecar project-tools.js
     workflowWebAllowed), and nothing said so. The room is the one the station counts for this step: the agent's own desk's, else the
     workstation's (worldmodel agentRoomId), with what a connected room shares. '' = a DISH is there, or nobody works the step.
     Two more starts leave it out (0.17 hold): FULL ACCESS brings the web to every start but a chat message that is not the owner's own
     (run-origin.js hostPowerWithheldFor), and never on another computer (REMOTE SSH); and a job that waited for a person goes on under
     the resume owner's origin (index.js resumeProfileFor), without a schedule's web and without Full Access. Only Run's keeps it.
     why = { outside, chat, waited } (webGaps): which of these this step can meet. */
  function outsideWeb(station, step, agentName, why) {
    if (!step || !step.agentId) return '';
    const gap = why || { outside: true }, run = 'in a job that waited for your decision', but = ', unless you started that job with Run.';
    const from = gap.outside ? 'a file, webhook, Gmail, chat or another workflow starts this workflow' : gap.chat ? 'a group chat, or a chat with anyone but you, starts this workflow' : '';
    if (!from && !gap.waited) return '';
    if (station.bayObjects(step.agentId, step.id).some(o => (typeof o === 'string' ? o : o.objectType) === 'dish')) return '';
    const room = named(station, station.agentRoomId(step.agentId, step.id));
    return (from ? 'When ' + from + ', this step cannot search the web.' + (gap.waited ? ' Nor can it ' + run + but : '') : 'I' + run.slice(1) + ', this step cannot search the web' + but) + ' To allow it, place a DISH in '
      + (room && (room.name || room.label) || 'the room with ' + (agentName || 'this agent') + '’s desk') + '.';
  }
  /* o = { step, agent, flow, starts (WorkflowLine.lineStarts), rules (how many triggers it has), fed (another workflow sends here), prop(id) } */
  function webGaps(o) {
    const full = o.agent.approvalMode === 'full' && o.agent.executionProfile !== 'remote-ssh', starts = o.starts || {}, flow = o.flow || {}, docks = flow.docks || {};
    const feeds = (starts.chanRows || []).filter(c => c.feeds === true), outside = !!(o.rules || o.fed || feeds.length);
    const clock = (starts.routines || []).some(r => r.runsLine && r.atEntry), at = (docks[o.step.id] || {}).col;
    // the steps that can still run once a person decided: from the one the gate sends the work back to
    const waits = (flow.gates || []).some(g => g.kind === 'loop' && at >= (docks[g.backTo] ? docks[g.backTo].col : g.col + 1)
      && (Verdict().isVerdictWord(g.when) || (o.prop(g.propId) || {}).onSpent === 'hold'));
    return { outside: outside && !full, chat: full && feeds.some(c => !c.filtered), waited: waits && (clock || (full && outside)) };
  }
  const Verdict = () => (typeof LineVerdict !== 'undefined' ? LineVerdict : require('./line-verdict.js'));
  const stepWeb = o => o.step && o.agent ? outsideWeb(o.station, o.step, o.agentName, webGaps(o)) : '';
  return { inspect, status, PURPOSE, ABILITY_NAMES, kind, label, access, outsideWeb, stepWeb };
});
